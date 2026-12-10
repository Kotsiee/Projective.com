import type { JSX } from "preact";
import { type Signal, useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { Button, InputText } from "@projective/ui/fields";
import { ConfirmPopup, Tooltip } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { calendarTime } from "@projective/ui/calendar";
import {
	type CalendarEvent,
	type EventMeeting,
	isRoomAddress,
	MEETING_PROVIDER_LABEL,
	type MeetingProvider,
} from "@projective/types/scheduling";
import { openSettings } from "@features/settings/core/settings-bridge.ts";
import { ScheduleService } from "../core/ScheduleService.ts";
import {
	checkJoinLink,
	draftMeeting,
	isGenerated,
	meetingOf,
	rememberProvider,
} from "../core/meeting-link.ts";
import { roomAccount } from "../hooks/room-accounts.ts";
import { MeetingProviderMark, MeetingProviderRail } from "./MeetingProviderRail.tsx";
import { CopyButton } from "./CopyButton.tsx";

/**
 * MeetingRoomField — the host's Video meeting section, on the event modal's Meeting tab (Decisions
 * #700, #711).
 *
 * **Opt-in.** The rail rests on None, which says so in words ("No video meeting added"): a new entry
 * is a plain Event, and only a provider or a pasted link that passes the allow-list makes it a meeting.
 *
 * **A made room is a status, never a field.** Meet, Zoom and Teams rooms are made on the host's own
 * account, so there is nothing to type: the section names the room ("Google Meet link ready", or
 * "Generated automatically on save" until it exists) with its provider's mark, and offers Copy link and
 * Regenerate. Regenerate replaces the room (the old link stops working), is confirmed first, and is
 * limited per entry by the server: inside the limit the button stays put, says when it opens in its
 * tooltip, and does nothing.
 *
 * **Not connected is a prompt, never a disabled field.** With no account to make the room on, the
 * section says so and offers Connect, which opens Settings over this modal (`openSettings`) so the draft
 * is kept and the account is read again when Settings closes, and Use a custom link instead.
 *
 * **Only a custom link is typed.** The Meeting link and Passcode fields exist for Custom link alone; the
 * link is checked as it is typed against the shared allow-list, and a YouTube or Twitch link is asked
 * of the server whether it is live or scheduled. The modal holds Save on both answers.
 */
export interface MeetingRoomFieldProps {
	event: CalendarEvent;
	/** Composing a new entry: nothing has been made yet, and nothing can be regenerated. */
	creating: boolean;
	tz: string;
	hour12: boolean;
	onPatch: (patch: Partial<CalendarEvent>) => void;
	/** Replace the generated link now. Absent on a new entry. */
	onRegenerate?: () => Promise<void>;
	/** A write from the modal is in flight. */
	regenerating?: boolean;
	/** The pasted stream's live check, shared with the modal's footer. */
	stream?: Signal<StreamVerdict | null>;
}

/** Where a pasted stream link's live check stands. */
export interface StreamVerdict {
	/** The link as checked, so a verdict never answers for a link that has since changed. */
	url: string;
	state: "checking" | "ok" | "refused";
	/** The refusal, or what the stream was found to be ("Live now on YouTube"). */
	message: string | null;
}

/** The provider's name, shortened for a button ("Connect Teams"). */
const SHORT: Partial<Record<MeetingProvider, string>> = {
	google: "Google Meet",
	zoom: "Zoom",
	microsoft_teams: "Teams",
};

export function MeetingRoomField(props: MeetingRoomFieldProps): JSX.Element {
	const { event, creating, tz, hour12 } = props;
	const meeting = meetingOf(event);
	// A pasted link keeps the provider it names (a pasted Meet link is a Meet room) but is still a link
	// the host typed, so it stays in the link field and the rail stays on Custom link.
	const pastedLink = !!meeting?.joinUrl && !isRoomAddress(meeting.joinUrl);
	const linkMode = !!meeting && (meeting.provider === "custom" || pastedLink);
	const generated = !!meeting && !linkMode && isGenerated(meeting.provider);
	const railValue: MeetingProvider | null = !meeting
		? null
		: linkMode
		? "custom"
		: meeting.provider;
	const railLabelId = `evm-provider-${event.id}`;

	/** Switch the room: off, onto a provider, or to a link (keeping one already pasted). */
	function pick(next: MeetingProvider | null): void {
		if (!next) {
			props.onPatch({ meeting: undefined });
			return;
		}
		if (isGenerated(next)) rememberProvider(next);
		props.onPatch({
			meeting: next === "custom" && linkMode && meeting ? meeting : draftMeeting(next),
		});
	}

	return (
		<section class="evm-doc__sec evm-meeting" tabIndex={-1} aria-labelledby={railLabelId}>
			<h3 class="evm-h" id={railLabelId}>Video meeting</h3>
			<MeetingProviderRail value={railValue} labelledBy={railLabelId} onChange={pick} />
			{!meeting
				? (
					<p class="evm-meeting__none" role="status">
						<span class="evm-meeting__none-title">No video meeting added</span>
						<span class="evm-room__note">
							Pick Google Meet, Zoom or Teams to have a room made on your account, or add a custom
							link.
						</span>
					</p>
				)
				: null}
			{meeting && generated
				? (
					<GeneratedRoom
						meeting={meeting}
						creating={creating}
						tz={tz}
						hour12={hour12}
						onRegenerate={props.onRegenerate}
						regenerating={props.regenerating ?? false}
						onUseLink={() => pick("custom")}
					/>
				)
				: null}
			{meeting && linkMode
				? (
					<div class="evm-form">
						<PastedRoom
							meeting={meeting}
							eventId={event.id}
							stream={props.stream}
							onPatch={(next) => props.onPatch({ meeting: { ...meeting, ...next } })}
						/>
					</div>
				)
				: null}
			{railValue === "microsoft_teams"
				? <p class="evm-room__note">Teams rooms need a work or school Microsoft account.</p>
				: null}
		</section>
	);
}

// #region Generated
function GeneratedRoom(props: {
	meeting: EventMeeting;
	creating: boolean;
	tz: string;
	hour12: boolean;
	onRegenerate?: () => Promise<void>;
	regenerating: boolean;
	onUseLink: () => void;
}): JSX.Element {
	const { meeting, creating } = props;
	const name = MEETING_PROVIDER_LABEL[meeting.provider];
	const short = SHORT[meeting.provider] ?? name;
	const account = roomAccount(meeting.provider);
	const link = meeting.joinUrl && isRoomAddress(meeting.joinUrl) ? meeting.joinUrl : null;

	if (account === "missing" && !link) {
		return (
			<div class="evm-meeting__connect">
				<p class="evm-room__note">
					{name} isn’t connected, so a link can’t be made for you yet.
				</p>
				<div class="evm-meeting__connect-acts">
					<Button
						variant="outlined"
						severity="neutral"
						size="sm"
						label={`Connect ${short}`}
						onClick={() => openSettings("integrations", "conferencing")}
					/>
					<Button
						variant="text"
						severity="secondary"
						size="sm"
						label="Use a custom link instead"
						onClick={props.onUseLink}
					/>
				</div>
			</div>
		);
	}

	const title = link
		? `${short} link ready`
		: creating || !meeting.pending
		? "Generated automatically on save"
		: "Being created…";
	const note = link
		? link
		: creating || !meeting.pending
		? `A ${short} room is made on your account when you save, and its link appears here.`
		: `The ${short} room is being made. Its link appears here in a moment.`;

	return (
		<div class="evm-roomstatus" data-ready={link ? "true" : undefined}>
			<span class="evm-roomstatus__mark" aria-hidden="true">
				<MeetingProviderMark provider={meeting.provider} />
			</span>
			<span class="evm-roomstatus__text">
				<span class="evm-roomstatus__title" role="status">{title}</span>
				<span class="evm-roomstatus__note" title={link ?? undefined}>{note}</span>
			</span>
			{link
				? (
					<span class="evm-roomstatus__acts">
						<CopyButton text={link} label="Copy link" done="Link copied" icon="copy" labelled />
						{props.onRegenerate
							? (
								<RegenerateButton
									after={meeting.regenerateAfter ?? null}
									busy={props.regenerating}
									tz={props.tz}
									hour12={props.hour12}
									onRegenerate={props.onRegenerate}
								/>
							)
							: null}
					</span>
				)
				: null}
		</div>
	);
}

/**
 * Regenerate, confirmed first because the old link stops working for everyone. Inside the server's
 * limit it is `aria-disabled` rather than `disabled`, so its tooltip can still say when it opens.
 */
function RegenerateButton(props: {
	after: number | null;
	busy: boolean;
	tz: string;
	hour12: boolean;
	onRegenerate: () => Promise<void>;
}): JSX.Element {
	// The clock the wait is judged on, moved on when the wait is over so the button opens by itself.
	const now = useSignal(Date.now());
	const cooling = props.after !== null && props.after > Math.max(now.value, Date.now());
	useEffect(() => {
		if (props.after === null) return;
		const wait = props.after - Date.now();
		if (wait <= 0) return;
		const id = setTimeout(() => (now.value = Date.now()), wait + 250);
		return () => clearTimeout(id);
	}, [props.after]);

	const inert = cooling || props.busy;
	const tip = cooling && props.after !== null
		? `You can make a new link again at ${
			calendarTime.fmtTime(props.after, props.tz, props.hour12)
		}. A link can be replaced once every 15 minutes, three times an hour.`
		: "Make a new link. A link can be replaced once every 15 minutes, three times an hour.";

	return (
		<ConfirmPopup
			label="Make a new meeting link"
			message="Make a new link? The current one stops working for everyone who has it."
			acceptLabel="Make a new link"
			rejectLabel="Keep this one"
			placement="bottom-end"
			onAccept={() => void props.onRegenerate()}
			trigger={(api) => (
				<Tooltip content={tip} density="compact">
					<Button
						triggerRef={api.ref}
						variant="outlined"
						severity="neutral"
						size="sm"
						icon={<Icon name="refresh" size="sm" />}
						label="Regenerate"
						aria-label={cooling ? tip : "Make a new meeting link"}
						aria-disabled={inert ? "true" : undefined}
						aria-expanded={api.expanded ? "true" : "false"}
						aria-controls={api.panelId}
						onClick={() => {
							if (!inert) api.toggle();
						}}
					/>
				</Tooltip>
			)}
		/>
	);
}
// #endregion

// #region Pasted
function PastedRoom(props: {
	meeting: EventMeeting;
	eventId: string;
	stream?: Signal<StreamVerdict | null>;
	onPatch: (next: Partial<EventMeeting>) => void;
}): JSX.Element {
	const { meeting, stream } = props;
	const raw = meeting.joinUrl?.trim() ?? "";
	const check = raw ? checkJoinLink(raw) : null;
	const errorId = `evm-joinlink-${props.eventId}`;
	const streamUrl = check?.ok && check.stream ? check.url : null;
	const verdict = stream?.value && stream.value.url === streamUrl ? stream.value : null;
	const error = check && !check.ok
		? check.message
		: verdict?.state === "refused"
		? verdict.message
		: null;

	// A stream is asked about once the host stops typing; the save door asks again regardless.
	useEffect(() => {
		if (!stream || !streamUrl) return;
		// A check that was still waiting out its debounce when the field unmounted (the host left the
		// Meeting tab) never ran, so a "checking" verdict for this link is asked again, not trusted.
		const known = stream.peek();
		if (known?.url === streamUrl && known.state !== "checking") return;
		stream.value = { url: streamUrl, state: "checking", message: null };
		const id = setTimeout(() => {
			void ScheduleService.checkMeetingLink(streamUrl).then((res) => {
				if (stream.peek()?.url !== streamUrl) return;
				stream.value = res.ok && res.data
					? {
						url: streamUrl,
						state: "ok",
						message: `${
							res.data.stream === "upcoming" ? "Scheduled" : "Live now"
						} on ${res.data.label}`,
					}
					: {
						url: streamUrl,
						state: "refused",
						message: res.message ?? "We couldn't check that stream.",
					};
			});
		}, 500);
		return () => clearTimeout(id);
	}, [streamUrl]);

	return (
		<>
			<label class="evm-field evm-field--wide evm-meeting__field">
				<span class="evm-field__label">Meeting link</span>
				<InputText
					size="sm"
					value={meeting.joinUrl ?? ""}
					maxLength={600}
					placeholder="https://… a meeting room or a live stream"
					aria-label="Meeting link"
					status={error ? "invalid" : "default"}
					aria-describedby={error || verdict ? errorId : undefined}
					onValueChange={(value: string) => {
						const joinUrl = value.trim() || null;
						const next = joinUrl ? checkJoinLink(joinUrl) : null;
						props.onPatch({
							joinUrl,
							pending: false,
							// The link names its own provider (a pasted Meet link is a Meet room); with no
							// valid link it is a link still to be pasted.
							provider: next?.ok ? next.provider : "custom",
						});
					}}
				/>
				{error
					? <p class="evm-refuse" id={errorId}>{error}</p>
					: verdict
					? (
						<p class="evm-room__note" id={errorId} role="status">
							{verdict.state === "checking" ? "Checking the stream…" : verdict.message}
						</p>
					)
					: (
						<p class="evm-room__note">
							Meet, Zoom, Teams, Webex, Jitsi and other vetted rooms, or a YouTube or Twitch stream
							that is live or scheduled.
						</p>
					)}
			</label>

			<label class="evm-field">
				<span class="evm-field__label">Passcode</span>
				<InputText
					size="sm"
					value={meeting.passcode ?? ""}
					maxLength={120}
					placeholder="Optional"
					aria-label="Meeting passcode"
					onValueChange={(passcode: string) => props.onPatch({ passcode: passcode.trim() || null })}
				/>
			</label>
		</>
	);
}
// #endregion
