import { fmtFullDate, fmtRange, fmtTime } from "@ui/calendar/core/time.ts";
import type { MeetLobby, RoomCheckIn, RoomJoinState } from "@projective/types/scheduling";

/**
 * The meeting lobby's clock and words (`/meet/rom-…`, Decision #703). Pure: the page and its island
 * read one implementation, so the server's first paint and the ticking client never disagree.
 *
 * The SERVER decides who may join (`scheduling.room_lobby`, `state`); the clock here only decides when,
 * from the window the server stamped (`opensAt`, `endsAt`), so a lobby left open across the opening
 * time enables Join without a reload, and a press is judged again by `room_join` either way.
 */

/** The lobby prints a 12-hour clock, as the calendar's grid and its modal do. */
const HOUR12 = true;

// #region Refusals
/** What a person is told when there is no way in yet, keyed by the door's state. */
export const ROOM_WHY_NOT: Record<Exclude<RoomJoinState, "open">, { title: string; body: string }> =
	{
		upcoming: {
			title: "This room isn't open yet",
			body: "It opens shortly before the start. Come back then, or join from your calendar.",
		},
		ended: { title: "This meeting has ended", body: "The room is closed." },
		cancelled: { title: "This meeting was cancelled", body: "There is nothing to join." },
		not_party: {
			title: "This room isn't yours",
			body: "Only the people on this meeting can join it.",
		},
		needs_rsvp: {
			title: "Say you're coming first",
			body: "Accept the invitation, and Join opens for you.",
		},
		unfunded: {
			title: "This session isn't paid for yet",
			body: "The room opens once your seat is paid for.",
		},
		unconfirmed: {
			title: "This call isn't confirmed yet",
			body: "The room opens once both of you have agreed the time.",
		},
		no_room: {
			title: "The room isn't ready",
			body: "The host's meeting room hasn't been created yet. Check back shortly.",
		},
		replaced: {
			title: "This link was replaced",
			body:
				"The host made a new link for this meeting. Use the one on your calendar, or ask them for it.",
		},
	};

/** The states the door refuses on, whatever the clock says. */
const BLOCKING: ReadonlySet<RoomJoinState> = new Set([
	"cancelled",
	"not_party",
	"needs_rsvp",
	"unfunded",
	"unconfirmed",
	"no_room",
	"replaced",
]);
// #endregion

// #region The clock
/** Where the meeting stands at `now`, by its window alone. */
export type LobbyPhase = "waiting" | "open" | "live" | "ended";

type Window = Pick<MeetLobby, "opensAt" | "startsAt" | "endsAt">;

export function lobbyPhase(l: Window, now: number): LobbyPhase {
	if (now >= l.endsAt) return "ended";
	if (now >= l.startsAt) return "live";
	if (now >= l.opensAt) return "open";
	return "waiting";
}

/** `3d 4h` · `2h 05m` · `14m 20s` · `45s` — a countdown, two units at most, never negative. */
export function countdown(ms: number): string {
	const total = Math.max(0, Math.ceil(ms / 1000));
	const days = Math.floor(total / 86_400);
	const hours = Math.floor((total % 86_400) / 3_600);
	const mins = Math.floor((total % 3_600) / 60);
	const secs = total % 60;
	if (days > 0) return `${days}d ${hours}h`;
	if (hours > 0) return `${hours}h ${String(mins).padStart(2, "0")}m`;
	if (mins > 0) return `${mins}m ${String(secs).padStart(2, "0")}s`;
	return `${secs}s`;
}

/** The status line's tone, which its stylesheet inks; the words always carry the fact. */
export type LobbyTone = "waiting" | "open" | "live" | "ended" | "blocked";

/** The lobby's one status line: where the meeting stands, ticking. */
export function lobbyStatus(
	l: Window & Pick<MeetLobby, "state">,
	now: number,
): { tone: LobbyTone; text: string } {
	if (l.state === "cancelled") return { tone: "blocked", text: "Meeting cancelled" };
	const phase = lobbyPhase(l, now);
	if (phase === "ended" || l.state === "ended") return { tone: "ended", text: "Meeting ended" };
	if (phase === "live") return { tone: "live", text: "Room open · Live now" };
	if (phase === "open") {
		return { tone: "open", text: `Room open · Starts in ${countdown(l.startsAt - now)}` };
	}
	return { tone: "waiting", text: `Starts in ${countdown(l.startsAt - now)}` };
}
// #endregion

// #region Joining
/** Whether Join can be pressed now, what it says, and why not when it cannot. */
export interface JoinGate {
	enabled: boolean;
	label: string;
	/** A sentence under the button when it is disabled; `null` when it is enabled. */
	reason: string | null;
	/** The host opening their own room before the window. */
	early: boolean;
}

/** `Join Google Meet` · `Join Zoom` · `Join meeting`. */
export function joinLabel(providerLabel: string | null): string {
	return providerLabel ? `Join ${providerLabel}` : "Join meeting";
}

export function joinGate(
	l: Window & Pick<MeetLobby, "state" | "role" | "hostEarly" | "providerLabel" | "timezone">,
	now: number,
): JoinGate {
	const label = joinLabel(l.providerLabel);
	if (BLOCKING.has(l.state)) {
		const why = ROOM_WHY_NOT[l.state as Exclude<RoomJoinState, "open">];
		return { enabled: false, label, reason: why.body, early: false };
	}
	const phase = lobbyPhase(l, now);
	if (phase === "ended" || l.state === "ended") {
		return { enabled: false, label, reason: ROOM_WHY_NOT.ended.body, early: false };
	}
	if (phase === "waiting") {
		if (l.role === "host" && l.hostEarly) {
			return { enabled: true, label: "Open room early", reason: null, early: true };
		}
		return {
			enabled: false,
			label,
			reason: `Join opens at ${fmtTime(l.opensAt, l.timezone, HOUR12)}.`,
			early: false,
		};
	}
	return { enabled: true, label, reason: null, early: false };
}
// #endregion

// #region Words
/**
 * `Tuesday, December 8, 2026` · `10:30 AM – 11:00 AM` — the meeting's when, in its parts. Its length
 * is `event-view.ts` `durationLabel`'s, which the page adds, so every calendar surface words it alike.
 */
export function lobbyWhen(l: Window & Pick<MeetLobby, "timezone">): { date: string; time: string } {
	return {
		date: fmtFullDate(l.startsAt, l.timezone),
		time: fmtRange(l.startsAt, l.endsAt, l.timezone, HOUR12),
	};
}

/** `Joined · 10:28 AM` or `Not joined yet`, for one roster row. */
export function checkInLabel(
	seatId: string,
	checkIns: readonly RoomCheckIn[],
	timezone: string,
): string {
	const hit = checkIns.find((c) => c.seatId === seatId);
	return hit ? `Joined · ${fmtTime(hit.at, timezone, HOUR12)}` : "Not joined yet";
}

/** `Europe/London` → `London · GMT`; the zone the lobby prints in, said plainly. */
export function zoneLabel(timezone: string, at: number): string {
	const city = timezone.split("/").pop()?.replaceAll("_", " ") ?? timezone;
	try {
		const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, timeZoneName: "short" })
			.formatToParts(new Date(at));
		const short = parts.find((p) => p.type === "timeZoneName")?.value;
		return short ? `${city} · ${short}` : city;
	} catch {
		return city;
	}
}
// #endregion
