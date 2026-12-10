import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { Select } from "@projective/ui/fields";
import { StatusDot, type StatusDotStatus } from "@projective/ui/display";
import { Tooltip } from "@projective/ui/feedback";
import {
	AVAILABILITY_BEHAVIOR_HINT,
	AVAILABILITY_BEHAVIOR_LABEL,
	AVAILABILITY_BEHAVIOR_ORDER,
	AvailabilityBehavior,
	type CalendarEvent,
	type Routine,
} from "@projective/types/scheduling";
import { calendarPage, requestNewRoutine, routinesOn } from "../core/calendar-state.ts";
import {
	entryHoldsTime,
	type EntryOrganisation,
	joinRoutine,
	leaveRoutine,
} from "../core/routine-view.ts";

const NONE = "none";
const NEW = "new";

/** Props for {@link AvailabilityBehaviorField}. */
export interface AvailabilityBehaviorFieldProps {
	value: AvailabilityBehavior;
	onChange: (next: AvailabilityBehavior) => void;
	/**
	 * The event modal's header: the Select alone, sized to its value, with the picked effect in its
	 * options' descriptions rather than a line beneath it.
	 */
	compact?: boolean;
}

/** Each behaviour's dot: the status vocabulary a person's own status uses (Decision #701). */
export const BEHAVIOR_DOT: Record<AvailabilityBehavior, StatusDotStatus> = {
	disruptive: "busy",
	tentative: "tentative",
	passive: "available",
	out_of_office: "not_working",
};

const BEHAVIOR_OPTIONS = AVAILABILITY_BEHAVIOR_ORDER.map((b) => ({
	value: b,
	label: AVAILABILITY_BEHAVIOR_LABEL[b],
	description: AVAILABILITY_BEHAVIOR_HINT[b],
}));

function isBehavior(value: string): value is AvailabilityBehavior {
	return (AvailabilityBehavior.options as readonly string[]).includes(value);
}

/**
 * The four behaviours as a Select (Decision #701): Busy · Tentative · Available · Not working, each
 * with its StatusDot (hue and shape) and what it does under it; the closed field shows the dot and
 * the name, and the picked one's effect is said beneath.
 */
export function AvailabilityBehaviorField(props: AvailabilityBehaviorFieldProps): JSX.Element {
	const { value, onChange, compact } = props;
	// A raw value would seed once and freeze (`useControllable`), and a routine can move this one.
	const bound = useSignal<string>(value);
	useEffect(() => {
		bound.value = value;
	}, [value]);
	return (
		<div class="cal-behavior" data-compact={compact ? "true" : undefined}>
			<Select
				size="sm"
				fluid={!compact}
				panelWidth={compact ? "auto" : undefined}
				value={bound}
				aria-label="Availability"
				options={BEHAVIOR_OPTIONS}
				optionTemplate={(opt) => (
					<>
						<StatusDot status={isBehavior(opt.value) ? BEHAVIOR_DOT[opt.value] : "busy"} />
						<span class="cal-behavior__opt">
							<span class="cal-behavior__opt-name">{opt.label}</span>
							<span class="cal-behavior__opt-desc">{opt.description}</span>
						</span>
					</>
				)}
				valueTemplate={(opt) => (
					<>
						<StatusDot status={isBehavior(opt.value) ? BEHAVIOR_DOT[opt.value] : "busy"} />
						<span>{opt.label}</span>
					</>
				)}
				onValueChange={(next) => {
					// There is always a behaviour: clearing is no choice.
					if (next && next !== value && isBehavior(next)) onChange(next);
					else bound.value = value;
				}}
			/>
			{compact ? null : <p class="cal-behavior__hint">{AVAILABILITY_BEHAVIOR_HINT[value]}</p>}
		</div>
	);
}

/** Props for {@link EventOrganiseFields}. */
export interface EventOrganiseFieldsProps {
	event: CalendarEvent;
	onChange: (change: EntryOrganisation) => void;
	/** The routine it just joined, for a composer that takes its cadence too. */
	onJoin?: (routine: Routine) => void;
}

/**
 * EventOrganiseFields — whether an entry holds its time against bookings, and which routine it is in,
 * for the event modal and the inspector alike (Decision #389).
 *
 * A commitment gets the ANSWER rather than a control it could only be refused on: somebody else is
 * relying on it, so it holds its time. Joining a routine takes on the routine's behaviour and leaving
 * one gives a passive entry its time back (Decision #441), and the Availability row shows that happen,
 * so nothing changes out of sight.
 */
export function EventOrganiseFields(props: EventOrganiseFieldsProps): JSX.Element {
	const { event, onChange } = props;
	const holds = entryHoldsTime(event);

	return (
		<>
			<section class="evm-doc__sec">
				<h3 class="evm-h">Availability</h3>
				{holds
					? (
						<p class="evm-room__note cal-behavior__fixed">
							<StatusDot status="busy" />
							<span>Busy. Somebody is relying on this, so it always blocks bookings.</span>
						</p>
					)
					: (
						<AvailabilityBehaviorField
							value={event.availabilityBehavior ?? "disruptive"}
							onChange={(availabilityBehavior) => onChange({ availabilityBehavior })}
						/>
					)}
			</section>
			<section class="evm-doc__sec">
				<h3 class="evm-h">Routine</h3>
				<RoutineSelect {...props} />
			</section>
		</>
	);
}

/** The routine an entry is in, as a Select: No routine, each live routine, and New routine…. */
function RoutineSelect(props: EventOrganiseFieldsProps & { compact?: boolean }): JSX.Element {
	const { event, onChange, onJoin } = props;
	const routines = routinesOn(calendarPage.value);
	// An archived routine is not on offer, so an entry still in one reads as in none.
	const current = routines.some((r) => r.id === event.routineId) ? event.routineId! : NONE;
	const picked = useSignal<string>(current);
	useEffect(() => {
		picked.value = current;
	}, [current]);

	function join(routine: Routine): void {
		onChange(joinRoutine(event, routine));
		onJoin?.(routine);
	}

	return (
		<Select
			size="sm"
			value={picked}
			aria-label="Routine"
			panelWidth={props.compact ? "auto" : undefined}
			class={props.compact ? "evm__routine" : undefined}
			options={[
				{ value: NONE, label: "No routine" },
				...routines.map((r) => ({ value: r.id, label: r.name })),
				{ value: NEW, label: "New routine…" },
			]}
			onValueChange={(next) => {
				if (next === NEW) {
					picked.value = current;
					requestNewRoutine(join);
					return;
				}
				const routine = routines.find((r) => r.id === next);
				if (routine) join(routine);
				else if (next === NONE && current !== NONE) onChange(leaveRoutine(event));
			}}
		/>
	);
}

/**
 * EventHeaderOrganise — Availability and Routine as two compact Selects in the event modal's header,
 * beside the Event · Reminder switch (Decision #711). They are facts about the whole entry rather than
 * fields of its Details, so they sit with its name. A commitment shows its answer (Busy, and why, on
 * hover) rather than a control it could only be refused on, as {@link EventOrganiseFields} does.
 */
export function EventHeaderOrganise(props: EventOrganiseFieldsProps): JSX.Element {
	const { event, onChange } = props;
	return (
		<>
			{entryHoldsTime(event)
				? (
					<Tooltip content="Somebody is relying on this, so it always blocks bookings." density="compact">
						<span class="evm__holds" tabIndex={0}>
							<StatusDot status="busy" />
							<span>Busy</span>
						</span>
					</Tooltip>
				)
				: (
					<AvailabilityBehaviorField
						compact
						value={event.availabilityBehavior ?? "disruptive"}
						onChange={(availabilityBehavior) => onChange({ availabilityBehavior })}
					/>
				)}
			{calendarPage.value ? <RoutineSelect {...props} compact /> : null}
		</>
	);
}
