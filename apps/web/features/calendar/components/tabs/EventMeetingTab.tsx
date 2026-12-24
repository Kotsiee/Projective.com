import type { JSX } from "preact";
import type { Signal } from "@preact/signals";
import { Icon } from "@projective/ui/icons";
import { type CalendarEvent, isRoomAddress } from "@projective/types/scheduling";
import { normalizeLink } from "@projective/types/links";
import { canInvite, type EventMode } from "../../core/event-view.ts";
import { meetingOf, ROOMLESS } from "../../core/meeting-link.ts";
import { EventAttendeePanel } from "../EventAttendeePanel.tsx";
import { EventGuestList } from "../EventGuestList.tsx";
import { LobbyCopyLink } from "../lobby/LobbyCopyLink.tsx";
import { MeetingRoomField, type StreamVerdict } from "../MeetingRoomField.tsx";

/**
 * EventMeetingTab — the event modal's Meeting tab (Decision #711): the room, who is asked, and what
 * they said, in that order, because that is the order a host sets a meeting up in.
 *
 *  1. **Video meeting.** For the host, {@link MeetingRoomField}: the provider rail and the room's own
 *     state (none, made, not connected, or a custom link). For everyone else, the room as facts: the
 *     provider, the join link and the passcode, or why there is none yet.
 *  2. **Invite & share.** The host's search (name, @handle, or an email where mail can leave) and, once
 *     the room has a lobby, **Copy lobby link** for its `/meet/rom-…` waiting page. A custom link has no
 *     lobby (the room is the host's own), so the button is absent rather than offered and refused.
 *  3. **Attendees.** The one three-track row (Decision #703): the face, who they are and their part,
 *     and their answer, with the host's hover-revealed Remove.
 *
 * A seat that cannot change something sees the answer, never a disabled control: an attendee has no
 * rail, no search and no Remove.
 */
export interface EventMeetingTabProps {
	event: CalendarEvent;
	mode: EventMode;
	tz: string;
	hour12: boolean;
	/** The host arranges the room and the list. */
	canEdit: boolean;
	/** The modal's one clock: whether the entry can still take an invitation is judged on it. */
	nowMs: number;
	onPatch: (patch: Partial<CalendarEvent>) => void;
	/** Take a server answer (an invitation sent or withdrawn) into the modal's working copy. */
	onServerUpdate: (event: CalendarEvent) => void;
	/** Replace the generated meeting link now (Decision #700). Absent on a new entry. */
	onRegenerate?: () => Promise<void>;
	regenerating?: boolean;
	/** A pasted stream's live check, which the modal's footer waits on. */
	stream?: Signal<StreamVerdict | null>;
}

/**
 * Why a host's own entry cannot take an invitation, or `null` when it can. The reasons
 * `scheduling.fn_invitable_event` refuses on, in the order a host can do something about them.
 */
function inviteBlock(event: CalendarEvent, mode: EventMode, nowMs: number): string | null {
	if (mode === "create") return "Save this event, then invite people here.";
	if (event.connected) return "This came from your connected calendar, so invite people there.";
	if (event.recurrenceRule || event.recurrenceParentId) {
		return "People can’t be invited to a repeating entry yet.";
	}
	if (event.status === "cancelled") return "This event was cancelled.";
	if (event.end <= nowMs) return "This event has ended.";
	if (event.reschedule && !canInvite(event, nowMs)) {
		return "Invitations open again once the vote on a new time closes.";
	}
	return canInvite(event, nowMs) ? null : "This entry can’t take invitations.";
}

export function EventMeetingTab(props: EventMeetingTabProps): JSX.Element {
	const { event, mode, canEdit, nowMs } = props;
	const meeting = meetingOf(event);
	const joinUrl = meeting?.joinUrl ?? null;
	const lobby = joinUrl && isRoomAddress(joinUrl) ? joinUrl : null;
	const roomable = !ROOMLESS.has(event.kind) || !!meeting;
	const block = canEdit ? inviteBlock(event, mode, nowMs) : null;
	const share = lobby ? <LobbyCopyLink text={lobby} /> : null;

	// #region The room
	const room = canEdit
		? (roomable
			? (
				<MeetingRoomField
					event={event}
					creating={mode === "create"}
					tz={props.tz}
					hour12={props.hour12}
					onPatch={props.onPatch}
					onRegenerate={props.onRegenerate}
					regenerating={props.regenerating}
					stream={props.stream}
				/>
			)
			: null)
		: <RoomFacts event={event} />;
	// #endregion

	// #region The people
	const roster = event.roster && event.roster.length > 0
		? <EventAttendeePanel roster={event.roster} />
		: null;
	const people = canEdit
		? (
			<section class="evm-doc__sec evm-meetingtab__people" aria-labelledby={`evm-share-${event.id}`}>
				<h3 class="evm-h" id={`evm-share-${event.id}`}>Invite &amp; share</h3>
				{block
					? (
						<>
							<p class="evm-room__note">{block}</p>
							{share ? <div class="cal-sum__invite">{share}</div> : null}
							{roster}
						</>
					)
					: (
						<EventGuestList
							event={event}
							onUpdate={props.onServerUpdate}
							inviteFirst
							share={share}
						/>
					)}
			</section>
		)
		: (
			<>
				{share ? <div class="cal-sum__invite">{share}</div> : null}
				{roster}
			</>
		);
	// #endregion

	return (
		<div class="evm-doc evm-meetingtab">
			{room}
			{people}
		</div>
	);
}

/** The room as an attendee reads it: what it runs on and how to get in, never a control. */
function RoomFacts({ event }: { event: CalendarEvent }): JSX.Element {
	const meeting = meetingOf(event);
	// Only an http(s) address becomes a link — a `javascript:` "room" would run in this origin.
	const joinHref = meeting?.joinUrl ? normalizeLink(meeting.joinUrl) : null;
	if (!meeting) {
		return (
			<section class="evm-doc__sec">
				<h3 class="evm-h">Video meeting</h3>
				<p class="evm-meeting__none">
					<span class="evm-meeting__none-title">No video meeting added</span>
				</p>
			</section>
		);
	}
	return (
		<section class="evm-doc__sec">
			<h3 class="evm-h">Video meeting</h3>
			<dl class="evm-facts">
				<div class="evm-facts__row">
					<dt>Provider</dt>
					<dd>{meeting.providerLabel}</dd>
				</div>
				<div class="evm-facts__row">
					<dt>Join link</dt>
					<dd>
						{joinHref
							? (
								<a class="evm-link ui-hit" href={joinHref} target="_blank" rel="noopener noreferrer">
									{meeting.joinUrl}
									<Icon name="external-link" size="2xs" />
								</a>
							)
							: meeting.joinUrl
							? <span class="evm-facts__note">{meeting.joinUrl}</span>
							: meeting.pending
							? (
								<span class="evm-facts__note">
									Not created yet — it appears here once the session is confirmed.
								</span>
							)
							: <span class="evm-facts__note">Not shared with you.</span>}
					</dd>
				</div>
				{meeting.passcode
					? (
						<div class="evm-facts__row">
							<dt>Passcode</dt>
							<dd class="evm-facts__code">{meeting.passcode}</dd>
						</div>
					)
					: null}
				{meeting.details
					? (
						<div class="evm-facts__row">
							<dt>Details</dt>
							<dd>{meeting.details}</dd>
						</div>
					)
					: null}
			</dl>
		</section>
	);
}
