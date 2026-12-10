// The engine's types by their core path: the barrel carries the engine's stylesheets.
import type { CalendarAttendee, CalendarMeetingMark } from "@ui/calendar/core/types.ts";
import { accentPaint, edgeFor, effectiveAccent, onAccentPaint } from "@ui/calendar/core/kinds.ts";
import {
	awaitsAnswer,
	type CalendarEvent,
	checkMeetingLink,
	isRoomAddress,
	MEETING_PROVIDER_LABEL,
	type MeetingProvider,
} from "@projective/types/scheduling";
import { hasMeeting } from "./meeting-link.ts";

/**
 * grid-marks — what the calendar engine draws on a card that the scheduling record says in its own
 * words (Decision #700): the faces of who else is on it, and the mark of its video meeting.
 *
 * The engine (`@projective/ui/calendar`) holds no roster vocabulary and no brand art, so the hosts
 * that hand it entries (`CalendarWorkspace`, `ProjectCalendar`, `ScheduleView`) pass each one through
 * {@link gridEvents} first. Every answer is cached per entry object, so a card's identity is stable
 * across renders for as long as the entry is.
 */

// #region Brand art
/**
 * The two providers with artwork in `shell/components/brand-marks.tsx` (`GoogleMark`,
 * `MicrosoftMark`, which the meeting rail also draws), as `data:` SVGs: an image the canvas can
 * decode, and never a hotlink, since a grid draws one per meeting on screen. Zoom and a link of the
 * host's own have none, and draw the engine's generic video glyph.
 */
const BRAND_SVG: Partial<Record<MeetingProvider, string>> = {
	google: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 18">` +
		`<path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z"/>` +
		`<path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18Z"/>` +
		`<path fill="#FBBC05" d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3-2.33Z"/>` +
		`<path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.47.9 11.43 0 9 0A9 9 0 0 0 .96 4.95l3 2.33C4.68 5.16 6.66 3.58 9 3.58Z"/>` +
		`</svg>`,
	microsoft_teams: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 18">` +
		`<rect x="1" y="1" width="7.5" height="7.5" fill="#F25022"/>` +
		`<rect x="9.5" y="1" width="7.5" height="7.5" fill="#7FBA00"/>` +
		`<rect x="1" y="9.5" width="7.5" height="7.5" fill="#00A4EF"/>` +
		`<rect x="9.5" y="9.5" width="7.5" height="7.5" fill="#FFB900"/>` +
		`</svg>`,
};

const BRAND_URL = Object.fromEntries(
	Object.entries(BRAND_SVG).map(([k, svg]) => [k, `data:image/svg+xml,${encodeURIComponent(svg)}`]),
) as Partial<Record<MeetingProvider, string>>;
// #endregion

// #region Marks
/**
 * The meeting mark for an entry, or `undefined` while it has none: a provider the host picked, or a
 * link of their own that passes the allow-list (`hasMeeting`). A pasted link is labelled by the app
 * it is on ("Whereby"), not by the bucket it is stored in ("Custom link").
 */
export function meetingMarkOf(event: CalendarEvent): CalendarMeetingMark | undefined {
	if (event.masked || !hasMeeting(event) || !event.meeting) return undefined;
	const { provider, joinUrl } = event.meeting;
	const link = joinUrl?.trim();
	const check = link && !isRoomAddress(link) ? checkMeetingLink(link) : null;
	const named = check?.ok ? check.provider : provider;
	const label = check?.ok ? check.label : MEETING_PROVIDER_LABEL[provider];
	const imageUrl = BRAND_URL[named];
	return imageUrl ? { label, imageUrl } : { label };
}

/**
 * The faces a card draws: everyone else on it, host first (the engine orders them). Only an entry
 * with more than one person on it has faces at all, so a solo entry draws no circle; and the viewer
 * is never one of them, since "who else is here" is what a card answers at a glance.
 */
export function facesOf(event: CalendarEvent): CalendarAttendee[] | undefined {
	const roster = event.roster ?? [];
	if (event.masked || roster.length <= 1) return undefined;
	const faces = roster
		.filter((a) => !a.isViewer)
		.map((a) => ({
			id: a.id,
			name: a.name,
			...(a.avatar ? { avatarUrl: a.avatar } : {}),
			isHost: a.role === "host",
		}));
	return faces.length > 0 ? faces : undefined;
}
// #endregion

// #region Boundary
/** An entry as the engine draws it. */
export type GridEvent = CalendarEvent & {
	attendeeFaces?: CalendarAttendee[];
	meetingMark?: CalendarMeetingMark;
};

const cache = new WeakMap<CalendarEvent, GridEvent>();

/**
 * Each entry with its faces and meeting mark, for the engine. An entry that has neither is passed
 * through as itself; one that has either is a copy, cached against the entry so a re-render hands the
 * engine the same object. Extra keys never reach a save: every write door parses its body with a Zod
 * schema, which strips keys it does not declare.
 */
export function gridEvents(events: readonly CalendarEvent[]): GridEvent[] {
	return events.map((event) => {
		const held = cache.get(event);
		if (held) return held;
		const attendeeFaces = facesOf(event);
		const meetingMark = meetingMarkOf(event);
		const next: GridEvent = attendeeFaces || meetingMark
			? {
				...event,
				...(attendeeFaces ? { attendeeFaces } : {}),
				...(meetingMark ? { meetingMark } : {}),
			}
			: event;
		cache.set(event, next);
		return next;
	});
}
// #endregion

// #region The card's colour, off the grid
/** A dot that stands for an entry's card beside the grid: its colour, and whether it is a ring. */
export interface EntryMark {
	/** A CSS colour value. */
	paint: string;
	/** Drawn as an outline rather than a fill, as the card is. */
	hollow: boolean;
}

/*
 * The engine's two groups painted as a pale WASH rather than a colour, named by asking the engine
 * rather than by spelling its tokens: a dot of either fill would vanish into the surface it sits on.
 */
const TENTATIVE_WASH = effectiveAccent("sync", "tentative", false);
const BUSY_WASH = effectiveAccent("sync", "busy", false);

/**
 * The dot an agenda row draws for an entry, so it matches the card on the grid: the card's own accent,
 * else the engine's state colour ({@link effectiveAccent}), read in the order `EventBlock` and the
 * canvas read them. A ring where the card is an outline: a ghost (open to bookings, or waiting on the
 * reader's answer; never a masked entry, whose one fact is its status), and a tentative card, whose
 * identity is its border. A wash draws by what makes its card legible: tentative by its edge, busy by
 * its ink.
 */
export function entryMark(event: CalendarEvent): EntryMark {
	const accent = event.accent ??
		effectiveAccent(event.kind, event.status, !!event.masked, event.allDay);
	const ghost = !event.masked && (awaitsAnswer(event) || event.availabilityBehavior === "passive");
	if (accent === TENTATIVE_WASH) {
		return { paint: `var(${edgeFor(accent).colour})`, hollow: true };
	}
	if (accent === BUSY_WASH) return { paint: onAccentPaint(accent), hollow: ghost };
	return { paint: accentPaint(accent), hollow: ghost };
}
// #endregion
