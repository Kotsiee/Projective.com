import { z } from "zod";
import { AssetItemSchema } from "../files/assets.ts";
import { EventAttendeeSchema, RsvpResponse } from "./coordination.ts";
import { RoomJoinState } from "./rooms.ts";

/**
 * The meeting lobby — `/meet/rom-…` read before anyone joins (Decision #703).
 *
 * `scheduling.room_lobby` answers where the signed-in caller stands with a room exactly as
 * `scheduling.room_join` would, without recording a press and without a provider's link: the link is
 * handed out only by the join itself, a `POST`. {@link RoomLobbyRowSchema} is that door's jsonb, and
 * {@link MeetLobbySchema} is the page's projection of it, joined to the entry the room belongs to as
 * the calendar reads it for this viewer.
 */

// #region The door's answer
/** What a room belongs to: a calendar entry, a discovery call, or a sitting of a session service. */
export const RoomKind = z.enum(["event", "call", "sitting"]);
export type RoomKind = z.infer<typeof RoomKind>;

/** The caller's part in a room, as the door judged it. */
export const RoomRole = z.enum(["host", "attendee"]);
export type RoomRole = z.infer<typeof RoomRole>;

/**
 * One person's first sign that they came: their own press of Join here, or the provider's record of
 * them in the room. Keyed by the seat the roster draws them in (an `event_attendees` id, plus `side`
 * for an entry's host, who may hold no row, or either side of a call), because the roster carries no
 * account ids.
 */
export const RoomCheckInRowSchema = z.object({
	attendee_id: z.string().uuid().nullable(),
	side: z.enum(["host", "requester"]).nullable(),
	at: z.string(),
});
export type RoomCheckInRow = z.infer<typeof RoomCheckInRowSchema>;

/**
 * `scheduling.room_lobby(p_slug)` — the door's jsonb. A refusal (`not_party`, `replaced`) carries
 * nothing but its state, so every other key is optional; `url` is always `NULL` here.
 */
export const RoomLobbyRowSchema = z.object({
	state: RoomJoinState,
	url: z.null(),
	role: RoomRole.nullable().optional(),
	kind: RoomKind.optional(),
	provider: z.string().max(40).nullable().optional(),
	title: z.string().nullable().optional(),
	starts_at: z.string().nullable().optional(),
	opens_at: z.string().nullable().optional(),
	closes_at: z.string().nullable().optional(),
	event_id: z.string().uuid().nullable().optional(),
	call_id: z.string().uuid().nullable().optional(),
	session_event_id: z.string().uuid().nullable().optional(),
	check_ins: z.array(RoomCheckInRowSchema).nullable().optional(),
});
export type RoomLobbyRow = z.infer<typeof RoomLobbyRowSchema>;
// #endregion

// #region The page's projection
/** A seat's check-in, as the roster draws it. */
export const RoomCheckInSchema = z.object({
	/** The roster row this belongs to ({@link EventAttendeeSchema} `id`). */
	seatId: z.string().min(1).max(120),
	/** Epoch ms of the first press or provider join. */
	at: z.number().int(),
});
export type RoomCheckIn = z.infer<typeof RoomCheckInSchema>;

/**
 * What the lobby shows a party to the room. A refusal that names nobody's meeting (`not_party`,
 * `replaced`) never reaches this shape: the page says only why, so a stranger learns nothing.
 */
export const MeetLobbySchema = z.object({
	/** The room's own slug (`rom-…`). */
	slug: z.string().min(1).max(40),
	/** The lobby's absolute address, the one a person copies and shares. */
	address: z.string().max(600),
	state: RoomJoinState,
	role: RoomRole.nullable(),
	kind: RoomKind,
	/** The provider's display name ("Google Meet", "Zoom"), or `null` for a meeting with no brand. */
	providerLabel: z.string().max(60).nullable(),
	title: z.string().max(200),
	/** The engagement, stage or service the meeting belongs to, read as the calendar names it. */
	context: z.object({ label: z.string().max(160), href: z.string().max(400).nullable() })
		.nullable(),
	startsAt: z.number().int(),
	endsAt: z.number().int(),
	/**
	 * When Join opens for everyone but the host (the door's `session_join_lead_minutes` before the
	 * start). The host may open their own event or call room before it.
	 */
	opensAt: z.number().int(),
	/** Whether the host may open this room before {@link opensAt} (an entry's or a call's, not a sitting's). */
	hostEarly: z.boolean(),
	passcode: z.string().max(120).nullable(),
	details: z.string().max(600).nullable(),
	/** The agenda as stored rich text; the page sanitises it again before it reaches the DOM. */
	agenda: z.string().max(8000),
	attachments: z.array(AssetItemSchema).max(50),
	roster: z.array(EventAttendeeSchema).max(200),
	checkIns: z.array(RoomCheckInSchema).max(200),
	/** The entry a seat answers, for an invited viewer who is not its host; `null` offers no answer. */
	rsvpEventId: z.string().max(120).nullable(),
	/** The viewer's own answer, when they hold a seat that is not the host's. */
	viewerResponse: RsvpResponse.nullable(),
	/** The zone the page prints times in: the viewer's own calendar's. */
	timezone: z.string().max(60),
});
export type MeetLobby = z.infer<typeof MeetLobbySchema>;
// #endregion
