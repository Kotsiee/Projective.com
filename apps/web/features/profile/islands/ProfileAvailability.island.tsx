import type { JSX } from "preact";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { styleVars } from "@ui/core/style.ts";
import "../styles/profile.css";
import { availabilityAt, localTimeLabel, wallClockAt } from "../core/hours.ts";
import { nowShare, weekRows } from "../core/hours-week.ts";
import { noteOpener, pickConsultation } from "../core/rig-actions.ts";
import { useMinuteClock } from "../hooks/useMinuteClock.ts";
import type { ProfileHours } from "../types/profile-types.ts";

/**
 * ProfileAvailability — the context bar's availability block for a seller with published hours
 * (Decision #688): one solid `--surface-1` region holding
 *
 *  - the live status — a dot and "Available now" ⁄ "Away" in the semibold status register, with its
 *    next edge after a middot ("Until 5:30 PM", "Back Mon 9:00 AM");
 *  - where they are and what time it is there, as one meta line ("Europe/London · 3:41 PM"; the time
 *    only while the owner shows their local clock, `settings.showLocalTime`);
 *  - the Mon–Sun grid: each day's working bands on a 24-hour track, its span in words, today marked
 *    and, while the clock shows, a "now" tick on it;
 *  - the way to act on it: **Book consultation** for a seller with a call offer, the full bookable
 *    calendar, and — on the owner's own page — **Edit hours**.
 *
 * An island because the status and the clock are a function of the CLOCK — the shared
 * `useMinuteClock`, re-derived on every minute boundary and on tab re-focus, which the sticky header
 * band ticks on too, so the two readouts cannot disagree. Every string comes from the pure,
 * clock-injected `core/hours.ts` ⁄ `core/hours-week.ts` in one fixed locale, so the server's first
 * byte and the island's first render agree character for character.
 */
export interface ProfileAvailabilityProps {
	hours: ProfileHours;
	/** The full calendar's address (`/[handle]/availability`), or `null` when there is none to link. */
	calendarHref: string | null;
	/** Show the owner's live local clock — their own switch (`settings.showLocalTime`). */
	showClock?: boolean;
	/** The seller offers a consultation call the hero's flow can book (a visitor's page only). */
	consult?: boolean;
	/** The owner's page: open their hours editor. */
	onEditHours?: () => void;
}

function pad(n: number): string {
	return n < 10 ? `0${n}` : String(n);
}

export default function ProfileAvailability(props: ProfileAvailabilityProps): JSX.Element {
	const { hours, calendarHref, showClock = true } = props;
	const now = useMinuteClock();

	const state = availabilityAt(hours, now.value);
	const clock = wallClockAt(hours.timezone, now.value);
	const rows = weekRows(hours.rules, clock.weekday);
	const timeLabel = localTimeLabel(hours.timezone, now.value);
	const timeAttr = `${pad(Math.floor(clock.minute / 60))}:${pad(clock.minute % 60)}`;
	const zone = hours.timezone.replace(/_/g, " ");
	const acts = props.consult || props.onEditHours || calendarHref;

	return (
		<div class="pf-avail" data-state={state.available ? "available" : "away"}>
			<p class="pf-avail__now" role="status">
				<span class="pf-avail__dot" aria-hidden="true" />
				<span class="pf-avail__status">{state.available ? "Available now" : "Away"}</span>
				{state.nextLabel && (
					<>
						<span class="pf-avail__sep" aria-hidden="true">·</span>
						<span class="pf-avail__next">{state.nextLabel}</span>
					</>
				)}
			</p>
			<p class="pf-avail__where">
				{zone}
				{showClock && (
					<>
						<span class="pf-avail__sep" aria-hidden="true">·</span>
						<time class="pf-avail__clock" dateTime={timeAttr}>{timeLabel}</time>
					</>
				)}
			</p>
			<ol class="pf-avail__week" aria-label="Working hours">
				{rows.map((row) => (
					<li
						key={row.weekday}
						class="pf-avail__day"
						data-today={row.today || undefined}
						data-off={row.times === null || undefined}
					>
						<span class="pf-avail__dayname">
							<abbr title={row.name}>{row.day}</abbr>
							{row.today && <span class="ui-visually-hidden">(today)</span>}
						</span>
						<span class="pf-avail__track" aria-hidden="true">
							{row.bands.map((band) => (
								<span
									key={band.from}
									class="pf-avail__band"
									style={styleVars({ "--pf-from": `${band.from}%`, "--pf-to": `${band.to}%` })}
								/>
							))}
							{row.today && showClock && (
								<span
									class="pf-avail__nowtick"
									style={styleVars({ "--pf-at": `${nowShare(clock.minute)}%` })}
								/>
							)}
						</span>
						<span class="pf-avail__times">{row.times ?? "Off"}</span>
					</li>
				))}
			</ol>
			{acts && (
				<div class="pf-avail__actions">
					{props.consult && (
						<Button
							size="sm"
							variant="outlined"
							severity="neutral"
							aria-haspopup="dialog"
							icon={<Icon name="calendar-plus" size="sm" />}
							onClick={(e: MouseEvent) => {
								noteOpener(e.currentTarget as HTMLElement);
								pickConsultation();
							}}
						>
							Book consultation
						</Button>
					)}
					{props.onEditHours && (
						<Button
							size="sm"
							variant="outlined"
							severity="neutral"
							icon={<Icon name="clock" size="sm" />}
							onClick={props.onEditHours}
						>
							Edit hours
						</Button>
					)}
					{calendarHref && (
						<a class="pf-avail__link ui-hit-line" href={calendarHref}>Full calendar</a>
					)}
				</div>
			)}
		</div>
	);
}
