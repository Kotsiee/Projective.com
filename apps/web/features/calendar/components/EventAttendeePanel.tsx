import type { JSX } from "preact";
import { Button } from "@projective/ui/fields";
import { Tooltip } from "@projective/ui/feedback";
import { Icon, type IconName } from "@projective/ui/icons";
import type { EventAttendee, RoomCheckIn, RsvpResponse } from "@projective/types/scheduling";
import { RSVP_LABEL, rsvpTally } from "@projective/types/scheduling";
import { profileHref } from "@features/projects/core/routing.ts";
import { UserAvatar } from "@web/components/UserAvatar.tsx";
import { checkInLabel } from "../core/meet-lobby.ts";

/**
 * EventAttendeePanel — who is coming, and what each of them said.
 *
 * The roster is the second question a reader has while looking at anything else on this modal ("can
 * this go ahead?"), which is why it lives in the side panel rather than a tab: it is context for the
 * agenda and for a proposed time, not a destination of its own. The meeting lobby (`/meet/rom-…`)
 * draws the same rows, with each person's check-in under their part (Decision #703).
 *
 * **One row, three tracks** (`auto 1fr auto`): the face; who they are (a plain name link, "(You)",
 * and their part on a second line); and what they said, with the host's Remove beside it. Remove is
 * revealed on the row's hover or focus, and always shown where there is no hover, so it neither
 * crowds every row nor hides from a keyboard or a touch screen. The host's own row never has one.
 *
 * **A status is never colour alone.** Each row carries the WORD ("Going", "Maybe", "Declined",
 * "Awaiting reply") beside a shaped mark, and the tone only reinforces it — so the panel survives a
 * colour-blindness overlay and a monochrome print with every fact intact.
 *
 * `pending` is drawn as a real state rather than an omission: to a host deciding whether a session is
 * viable, "has not answered" and "said no" are different facts, and folding one into the other is how
 * a cohort of eight silently becomes a cohort of three.
 */
export interface EventAttendeePanelProps {
	roster: EventAttendee[];
	/** Head count of the seats entitled to vote, when the reader is looking at a ballot. */
	note?: string | null;
	/** Remove one person from the entry. Given to a host who may still change the list, and only then. */
	onWithdraw?: (seat: EventAttendee) => void;
	/** The panel's heading. Default: "Attendees". */
	title?: string;
	/**
	 * Who has come, for the meeting lobby: each row then says "Joined · 10:28 AM" or "Not joined yet"
	 * after its part, printed in `timezone`. Absent on the modal and the inspector.
	 */
	checkIns?: { list: readonly RoomCheckIn[]; timezone: string };
}

/** The tone each answer reinforces its own word with. */
const RSVP_TONE: Record<RsvpResponse, string> = {
	accepted: "success",
	rejected: "danger",
	tentative: "warning",
	pending: "muted",
};

/** The shaped mark each answer carries beside its word. */
const RSVP_MARK: Record<RsvpResponse, IconName> = {
	accepted: "check",
	rejected: "close",
	tentative: "help",
	pending: "hourglass",
};

function partOf(a: EventAttendee): string {
	if (a.role === "host") return "Host";
	if (a.isGuest) return "Guest";
	if (a.role === "optional") return "Optional";
	return "Participant";
}

export function EventAttendeePanel(props: EventAttendeePanelProps): JSX.Element {
	const { roster, checkIns } = props;
	const tally = rsvpTally(roster);

	return (
		<aside class="evm-rail" aria-label={props.title ?? "Attendees"}>
			<header class="evm-rail__head">
				<h3 class="evm-rail__title">{props.title ?? "Attendees"}</h3>
				<span class="evm-rail__count">{roster.length}</span>
			</header>

			<p class="evm-rail__tally">
				{tally.accepted} going · {tally.tentative} maybe · {tally.rejected} declined
				{tally.pending > 0 ? ` · ${tally.pending} awaiting reply` : ""}
			</p>

			<ul class="evm-people" aria-label="Participant list">
				{roster.map((a) => {
					const removable = !!props.onWithdraw && a.role !== "host";
					const name = a.handle ? a.name : a.email ?? a.name;
					const checkIn = checkIns ? checkInLabel(a.id, checkIns.list, checkIns.timezone) : null;
					const joined = !!checkIns?.list.some((c) => c.seatId === a.id);
					return (
						<li
							key={a.id}
							class="evm-people__row"
							data-viewer={a.isViewer ? "true" : undefined}
							data-removable={removable ? "true" : undefined}
						>
							<UserAvatar
								image={a.avatar ?? undefined}
								label={a.email ?? a.name}
								size={36}
								alt=""
							/>
							<span class="evm-people__id">
								<span class="evm-people__name" title={a.email}>
									{a.handle
										? (
											<a class="evm-people__link ui-hit-line" href={profileHref(a.handle)}>
												{name}
											</a>
										)
										: <span class="evm-people__plain">{name}</span>}
									{a.isViewer ? <span class="evm-people__you">(You)</span> : null}
								</span>
								<span class="evm-people__role">
									{partOf(a)}
									{a.undelivered ? " · Email not delivered" : ""}
									{a.note ? ` · ${a.note}` : ""}
									{checkIn
										? (
											<span class="evm-people__seen" data-joined={joined ? "true" : undefined}>
												{` · ${checkIn}`}
											</span>
										)
										: null}
								</span>
							</span>
							<span class="evm-people__end">
								<span class="evm-people__rsvp" data-tone={RSVP_TONE[a.response]}>
									<Icon name={RSVP_MARK[a.response]} size="2xs" class="evm-people__mark" />
									{RSVP_LABEL[a.response]}
								</span>
								{removable
									? (
										<Tooltip content="Remove attendee" density="compact">
											<Button
												variant="text"
												severity="danger"
												size="sm"
												iconOnly
												class="evm-people__remove"
												icon={<Icon name="close" size="sm" />}
												aria-label={`Remove ${name}`}
												onClick={() => props.onWithdraw?.(a)}
											/>
										</Tooltip>
									)
									: null}
							</span>
						</li>
					);
				})}
			</ul>

			{props.note
				? (
					<Tooltip content="Everyone invited except the host, who authored the options.">
						<p class="evm-rail__note" tabIndex={0}>
							<Icon name="info" size="2xs" />
							{props.note}
						</p>
					</Tooltip>
				)
				: null}
		</aside>
	);
}
