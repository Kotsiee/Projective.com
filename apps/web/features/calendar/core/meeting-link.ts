import {
	type CalendarEvent,
	checkMeetingLink,
	type EntryRoom,
	type EventMeeting,
	isRoomAddress,
	type LiveStreamRef,
	MEETING_PROVIDER_LABEL,
	MeetingProvider,
} from "@projective/types/scheduling";
import type { ConnectionsView } from "@projective/types/integrations";
import { normalizeLink } from "@projective/types/links";
import { LocalKeys, readStored, writeStored } from "@web/utils/storage-keys.ts";

/**
 * meeting-link — an entry's room as the composer holds it (Decision #700).
 *
 * **A room is opt-in.** A new entry is a plain Event with no provider and no link; its host adds a video
 * meeting by picking a provider, or pastes a link. Only then is it an "Event · Meeting"
 * ({@link hasMeeting}).
 *
 * **The LINK decides the provider**, never the other way round: a host who picked Zoom and then pasted
 * a Meet link has a Meet room. Which links may be pasted at all is the shared allow-list in
 * `@projective/types/scheduling` (`checkMeetingLink`), which the save door runs again.
 */

// #region Generated rooms
/**
 * The providers whose room is CREATED for the host through their integration rather than pasted:
 * the composer shows the link read-only for them, and the room stays `pending` until it exists.
 */
export const GENERATED_PROVIDERS: readonly MeetingProvider[] = [
	"google",
	"zoom",
	"microsoft_teams",
];

/** Whether a provider's room is made for its host rather than pasted. */
export function isGenerated(provider: MeetingProvider): boolean {
	return GENERATED_PROVIDERS.includes(provider);
}

/** The provider "Add video meeting" starts on: the host's last pick, else Google Meet. */
export function rememberedProvider(): MeetingProvider {
	const parsed = MeetingProvider.safeParse(
		readStored("local", LocalKeys.CALENDAR_MEETING_PROVIDER),
	);
	return parsed.success ? parsed.data : "google";
}

/** Remember a host's pick for the next meeting they add. */
export function rememberProvider(provider: MeetingProvider): void {
	writeStored("local", LocalKeys.CALENDAR_MEETING_PROVIDER, provider);
}

/**
 * Whether the viewer holds an account a room can be made on, as `scheduling.fn_room_connection` will
 * judge it. A Teams room is made through the Microsoft connection.
 */
export function canMintOn(provider: MeetingProvider, view: ConnectionsView): boolean {
	const slug = provider === "microsoft_teams" ? "outlook" : provider;
	return view.connections.some((c) =>
		c.providerSlug === slug && c.status === "active" && c.grantedKinds.includes("conferencing")
	);
}

/** The kinds that are a moment or a held span rather than a gathering, and so have no room. */
export const ROOMLESS: ReadonlySet<CalendarEvent["kind"]> = new Set([
	"general",
	"deadline",
	"busy",
]);

/** The room as it stands, or `null` for none: a new entry has none until its host adds one. */
export function meetingOf(event: CalendarEvent): EventMeeting | null {
	return event.meeting ?? null;
}

/** A room freshly picked in the composer: a generated one waits to be made, a pasted one for its link. */
export function draftMeeting(provider: MeetingProvider): EventMeeting {
	return {
		provider,
		providerLabel: MEETING_PROVIDER_LABEL[provider],
		joinUrl: null,
		passcode: null,
		details: null,
		pending: isGenerated(provider),
	};
}

/**
 * Whether an entry carries a video meeting: a provider that makes one, or a pasted link that passes
 * the allow-list (or the room's own `/meet` address). This is what turns "Event" into
 * "Event · Meeting" and puts a provider mark on its block.
 */
export function hasMeeting(event: Pick<CalendarEvent, "meeting">): boolean {
	const meeting = event.meeting;
	if (!meeting) return false;
	if (isGenerated(meeting.provider)) return true;
	const link = meeting.joinUrl?.trim();
	return !!link && (isRoomAddress(link) || checkMeetingLink(link).ok);
}

/**
 * What saving an entry from the modal says about its room: what the modal showed, so the pick its
 * host saw is the pick that is saved. `null` is no room. A room's own `/meet` address is never sent
 * back as a pasted link; the server decides whether a provider's room can be minted.
 */
export function roomOf(event: CalendarEvent): EntryRoom | null {
	if (ROOMLESS.has(event.kind)) return null;
	const meeting = meetingOf(event);
	if (!meeting) return null;
	const { provider, joinUrl, passcode } = meeting;
	const pasted = joinUrl && !isRoomAddress(joinUrl) ? normalizeLink(joinUrl) : null;
	const link = pasted?.startsWith("https://") ? pasted : null;
	if (!isGenerated(provider) && !link) return null;
	return { provider, link, passcode };
}
// #endregion

/** The outcome of {@link checkJoinLink}. */
export type JoinLinkCheck =
	| { ok: true; provider: MeetingProvider; url: string; stream: LiveStreamRef | null }
	| { ok: false; message: string };

/**
 * Validate a pasted join link against the shared allow-list and name the provider it belongs to. A
 * YouTube or Twitch link passes here on its shape alone, with `stream` set: whether it is live or
 * scheduled is asked of the server (`ScheduleService.checkMeetingLink`).
 */
export function checkJoinLink(raw: string): JoinLinkCheck {
	const check = checkMeetingLink(raw);
	return check.ok
		? { ok: true, provider: check.provider, url: check.url, stream: check.stream }
		: { ok: false, message: check.message };
}
