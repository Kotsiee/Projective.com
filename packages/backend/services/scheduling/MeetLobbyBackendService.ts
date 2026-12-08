import {
	type CalendarEvent,
	type EventAttendee,
	MEETING_PROVIDER_LABEL,
	type MeetingProvider,
	type MeetLobby,
	redactEventForViewer,
	type RoomCheckIn,
	type RoomJoinState,
	type RoomLobbyRow,
} from "@projective/types/scheduling";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { RoomBackendService } from "../integrations/RoomBackendService.ts";
import { readCalendarEvent, readCallEvent, readReaderZone } from "./live-calendar.ts";

/**
 * MeetLobbyBackendService — the pre-meeting lobby at `/meet/rom-…` (Decision #703).
 *
 * The room's own door (`scheduling.room_lobby`) says where the reader stands and what the room belongs
 * to; the entry or call is then read exactly as the reader's calendar reads it and passed through the
 * same privacy projection, so the lobby shows nothing the event modal would not. Nothing here records
 * a press or carries a provider's link: joining is {@link RoomBackendService.join}, behind a `POST`.
 */

/** What the lobby read answers: the reader's standing, and the lobby when they are a party. */
export interface MeetLobbyRead {
	state: RoomJoinState;
	/** `null` for a refusal that names nobody's meeting (`not_party`, `replaced`). */
	lobby: MeetLobby | null;
}

/** The states that say only why: the page shows a stranger nothing of the meeting. */
const REFUSALS: ReadonlySet<RoomJoinState> = new Set(["not_party", "replaced"]);

/** The synthetic seat id an entry's host is drawn under when the roster holds no row for them. */
export const HOST_SEAT = "host";

// #region Composition
function ms(iso: string | null | undefined): number | null {
	if (!iso) return null;
	const t = Date.parse(iso);
	return Number.isFinite(t) ? t : null;
}

function providerLabelOf(row: RoomLobbyRow, event: CalendarEvent | null): string | null {
	if (event?.meeting?.providerLabel) return event.meeting.providerLabel;
	const provider = row.provider ?? event?.conferenceProvider ?? null;
	if (!provider || provider === "custom") return null;
	return MEETING_PROVIDER_LABEL[provider as MeetingProvider] ?? null;
}

/**
 * The roster the lobby draws: the entry's own, with its host first. An entry's host may hold no
 * attendee row (one with nobody invited has no roster at all), so they are drawn from `organiser`.
 */
function rosterOf(event: CalendarEvent | null): EventAttendee[] {
	const roster = event?.roster ?? [];
	if (!event?.organiser || roster.some((seat) => seat.role === "host")) return roster;
	const host: EventAttendee = {
		...event.organiser,
		id: HOST_SEAT,
		role: "host",
		response: "accepted",
		respondedAt: null,
		isViewer: event.viewerIsHost === true,
		note: null,
	};
	return [host, ...roster];
}

/** Each check-in on the roster row it belongs to; one the roster cannot place is dropped. */
function checkInsOf(
	row: RoomLobbyRow,
	roster: readonly EventAttendee[],
	event: CalendarEvent | null,
): RoomCheckIn[] {
	const ids = new Set(roster.map((seat) => seat.id));
	const hostId = roster.find((seat) => seat.role === "host")?.id ?? null;
	const out = new Map<string, number>();
	for (const c of row.check_ins ?? []) {
		const at = ms(c.at);
		if (at === null) continue;
		let seat: string | null = null;
		if (c.attendee_id && ids.has(c.attendee_id)) seat = c.attendee_id;
		else if (event?.callId && c.side) seat = `${event.callId}-${c.side}`;
		else if (c.side === "host") seat = hostId;
		if (!seat || !ids.has(seat)) continue;
		const known = out.get(seat);
		if (known === undefined || at < known) out.set(seat, at);
	}
	return [...out].map(([seatId, at]) => ({ seatId, at })).sort((a, b) => a.at - b.at);
}

/**
 * The lobby a party sees, from the door's answer and the entry as their calendar projects it.
 * `event` is `null` for a sitting, which the lobby draws from the door's facts alone.
 */
export function composeLobby(input: {
	slug: string;
	origin: string;
	row: RoomLobbyRow & { kind: NonNullable<RoomLobbyRow["kind"]> };
	event: CalendarEvent | null;
	timezone: string;
}): MeetLobby {
	const { row, event } = input;
	const startsAt = ms(row.starts_at) ?? event?.start ?? 0;
	const endsAt = ms(row.closes_at) ?? event?.end ?? startsAt;
	const roster = rosterOf(event);
	const seat = roster.find((a) => a.isViewer);
	const answerable = row.kind === "event" && !!event && !!seat && seat.role !== "host";
	return {
		slug: input.slug,
		address: `${input.origin.replace(/\/+$/, "")}/meet/${input.slug}`,
		state: row.state,
		role: row.role ?? null,
		kind: row.kind,
		providerLabel: providerLabelOf(row, event),
		title: (event?.title || row.title || "Meeting").slice(0, 200),
		context: event?.meta ? { label: event.meta, href: event.href ?? null } : null,
		startsAt,
		endsAt,
		opensAt: ms(row.opens_at) ?? startsAt,
		hostEarly: row.kind !== "sitting",
		passcode: event?.meeting?.passcode ?? null,
		details: event?.meeting?.details ?? null,
		agenda: event?.description ?? "",
		attachments: event?.attachments ?? [],
		roster,
		checkIns: checkInsOf(row, roster, event),
		rsvpEventId: answerable ? event.id : null,
		viewerResponse: answerable ? (event.userAttendeeStatus ?? seat.response) : null,
		timezone: input.timezone,
	};
}
// #endregion

export class MeetLobbyBackendService {
	/**
	 * The lobby for room `slug`, as this signed-in person may read it. `origin` is the site's own, for
	 * the address a person copies. A refusal answers its state with no lobby; a read that fails is a
	 * `503` the page words in its own terms.
	 */
	static async read(
		slug: string,
		actor: ReadActor,
		origin: string,
		now: number = Date.now(),
	): Promise<ServiceResult<MeetLobbyRead>> {
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to see this meeting." });
		const door = await RoomBackendService.lobby(slug, actor);
		if (!door.ok || !door.data) return fail(door.status, { message: door.message });
		const row = door.data;
		if (REFUSALS.has(row.state) || !row.kind) return ok({ state: row.state, lobby: null });
		const kind = row.kind;
		try {
			let event: CalendarEvent | null = null;
			let timezone: string;
			if (kind === "event" && row.event_id) {
				const loaded = await readCalendarEvent(
					actor,
					{ scope: "personal", eventId: row.event_id },
					now,
				);
				if (!loaded) return ok({ state: "not_party", lobby: null });
				event = redactEventForViewer(loaded.event, { authenticated: true, handle: null });
				timezone = loaded.tz;
			} else {
				if (kind === "call" && row.call_id) {
					const call = await readCallEvent(actor, row.call_id, now);
					event = call ? redactEventForViewer(call, { authenticated: true, handle: null }) : null;
				}
				timezone = await readReaderZone(actor);
			}
			return ok({
				state: row.state,
				lobby: composeLobby({ slug, origin, row: { ...row, kind }, event, timezone }),
			});
		} catch (err) {
			console.error("[meet:lobby]", err instanceof Error ? err.message : err);
			return fail(503, {
				message: "We couldn't read this meeting just now. Try again in a moment.",
			});
		}
	}
}
