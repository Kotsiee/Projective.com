import type { JSX } from "preact";
import { useSignal, useSignalEffect } from "@preact/signals";
import { StatusDot } from "@projective/ui/display";
import { Button } from "@projective/ui/fields";
import { Popover } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { statusLine } from "@web/features/shell/core/account-setup.ts";
import { myPresence, seedPresence } from "@web/features/shell/core/presence-state.ts";
import { UserStatusPicker } from "@web/features/shell/components/UserStatusPicker.tsx";
import { type HomeStatusSource, liveHomeStatus } from "../core/home-status.ts";
import "../styles/home.css";

/** Props for {@link HomeStatusControl}. */
export interface HomeStatusControlProps {
	source: HomeStatusSource;
	/** The working-hours editor Auto reads; the panel's way there. `null` hides the link. */
	hoursHref: string | null;
}

/**
 * HomeStatusControl — the `/home` band's status (Decision #701): the dot and the status now ("Busy,
 * until 3:00 PM") as one small Button BESIDE the facts line, never inside it (§B.11), that opens the
 * status picker in a popover — the same picker as the header's account menu, writing through the same
 * store, so the avatar's pip, the header dot and this control change together.
 */
export default function HomeStatusControl(props: HomeStatusControlProps): JSX.Element {
	const open = useSignal(false);
	useSignalEffect(() => {
		seedPresence(props.source.presence);
	});
	const now = Date.now();
	const reading = liveHomeStatus(props.source, now);
	const doc = myPresence.value ?? props.source.presence;
	const shown = doc?.showAvailabilityStatus ?? true;
	const hint = [reading?.note ?? null, shown ? null : "Hidden from others"].filter(Boolean).join(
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
					title={hint || undefined}
					aria-haspopup="dialog"
					aria-expanded={api.expanded ? "true" : "false"}
					aria-controls={api.panelId}
					onClick={api.toggle}
					icon={<StatusDot status={reading?.tone ?? "away"} />}
				>
					{reading ? statusLine(reading) : "Set a status"}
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
						<span>Working hours Auto reads</span>
					</a>
				)
				: null}
		</Popover>
	);
}
