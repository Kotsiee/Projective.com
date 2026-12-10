import type { JSX } from "preact";
import { useSignal, useSignalEffect } from "@preact/signals";
import { StatusDot } from "@projective/ui/display";
import { Button } from "@projective/ui/fields";
import { Popover } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { ownStatusReading, statusLine } from "@web/features/shell/core/account-setup.ts";
import { myPresence, seedPresence } from "@web/features/shell/core/presence-state.ts";
import { UserStatusPicker } from "@web/features/shell/components/UserStatusPicker.tsx";
import { type HomeStatusSource, liveHomeStatus } from "../core/home-status.ts";
import "../styles/home.css";

/** Props for {@link HomeStatusControl}. */
export interface HomeStatusControlProps {
	source: HomeStatusSource;
	/** The working-hours editor the sync reads; the panel's way there. `null` hides the link. */
	hoursHref: string | null;
}

/**
 * HomeStatusControl — the `/home` band's status (Decisions #701, #718): the dot and the status now
 * ("Busy, until 3:00 PM") as one small pill in the top bar's first cell, never inside the facts line
 * (§B.11), that opens the status picker in a popover. There is always a status to name — Available
 * when nothing says otherwise, never "Set a status". The popover holds the same picker as the header's
 * account menu (its calendar-sync switch first), writing through the same store, so the avatar's pip,
 * the header dot and this control change together; its foot links to the working hours.
 */
export default function HomeStatusControl(props: HomeStatusControlProps): JSX.Element {
	const open = useSignal(false);
	useSignalEffect(() => {
		seedPresence(props.source.presence);
	});
	const now = Date.now();
	const reading = ownStatusReading(liveHomeStatus(props.source, now));
	const doc = myPresence.value ?? props.source.presence;
	const shown = doc?.showAvailabilityStatus ?? true;
	const hint = [reading.note, shown ? null : "Hidden from others"].filter(Boolean).join(
		". ",
	);

	return (
		<Popover
			open={open}
			placement="bottom"
			label="Your status"
			class="home-status-pop"
			trigger={(api) => (
				<Button
					class="home-status"
					severity="neutral"
					variant="outlined"
					size="sm"
					rounded
					triggerRef={api.ref}
					aria-haspopup="dialog"
					aria-expanded={api.expanded ? "true" : "false"}
					aria-controls={api.panelId}
					onClick={api.toggle}
					icon={<StatusDot status={reading.tone} />}
				>
					{statusLine(reading)}
					{reading.note
						? <span class="home-status__note" aria-hidden="true">· {reading.note}</span>
						: null}
					<span class="ui-visually-hidden">
						{`${hint ? `. ${hint}` : ""}. Change your status`}
					</span>
				</Button>
			)}
		>
			<UserStatusPicker
				hours={props.source.hours}
				load={props.source.load}
				now={now}
				idPrefix="home-status"
			/>
			{props.hoursHref
				? (
					<a class="home-status-pop__link" href={props.hoursHref}>
						<Icon name="clock" size="sm" />
						<span>Working hours</span>
					</a>
				)
				: null}
		</Popover>
	);
}
