import type { CalendarEvent, OrganiseEntryInput, Routine } from "@projective/types/scheduling";
import { AVAILABILITY_BEHAVIOR_SHORT } from "@projective/types/scheduling";

/**
 * routine-view — what the lane, the inspector and the event modal read off a routine (Decision #389).
 * Pure, and free of the calendar engine's stylesheets, so a unit test can reach it.
 */

/** What organising an entry changes: its routine (`null` is out of it) and its behaviour. */
export type EntryOrganisation = Partial<
	Pick<CalendarEvent, "availabilityBehavior"> & Pick<OrganiseEntryInput, "routineId">
>;

/** The same change as a working copy spells it, where no routine is an absent field. */
export function organisedPatch(change: EntryOrganisation): Partial<CalendarEvent> {
	const { routineId, ...rest } = change;
	return routineId === undefined ? rest : { ...rest, routineId: routineId ?? undefined };
}

// #region Reading
/** A row of the lane: a routine and what it holds, or the entries in no routine at all. */
export interface RoutineGroups {
	groups: { routine: Routine; members: CalendarEvent[] }[];
	loose: CalendarEvent[];
}

/**
 * Split the list's rows by routine, in the order the routines were made. An entry whose routine is not
 * among the live ones (it was archived) is simply an entry again, which is what archiving promises.
 */
export function groupByRoutine(
	rows: readonly CalendarEvent[],
	routines: readonly Routine[],
): RoutineGroups {
	const live = new Set(routines.map((r) => r.id));
	return {
		groups: routines.map((routine) => ({
			routine,
			members: rows.filter((e) => e.routineId === routine.id),
		})),
		loose: rows.filter((e) => !e.routineId || !live.has(e.routineId)),
	};
}

/**
 * The routine's facts in the Meta register, in reading order: how much it holds, then its behaviour's
 * word. Separate, so a `MetaLine` can set the count in tabular figures.
 */
export function routineFacts(routine: Routine, count: number): [count: string, behaviour: string] {
	return [
		`${count} ${count === 1 ? "entry" : "entries"}`,
		AVAILABILITY_BEHAVIOR_SHORT[routine.behavior],
	];
}

/** The routine's line in the Meta register: "3 entries · Available". */
export function routineMeta(routine: Routine, count: number): string {
	return routineFacts(routine, count).join(" · ");
}

/** Whether somebody else relies on this entry, so it can only hold its time (`fn_event_holds_time`). */
export function entryHoldsTime(event: CalendarEvent): boolean {
	return event.kind === "session" || event.kind === "booking" || !!event.projectId ||
		(event.roster?.length ?? 0) > 0;
}

/**
 * Moving an entry into a routine: it takes the routine's behaviour, unless somebody relies on it, in
 * which case it keeps holding its time.
 */
export function joinRoutine(event: CalendarEvent, routine: Routine): EntryOrganisation {
	return {
		routineId: routine.id,
		...(entryHoldsTime(event) ? {} : { availabilityBehavior: routine.behavior }),
	};
}

/**
 * What a blank entry starts with beyond its time: the routine it is made in and what that routine lends
 * it, or what a duplicate carries over from its original (`duplicateSeed`). Spread over the blank by the composer, so it can never move, rename or re-identify it.
 */
export type EntrySeed = Partial<
	Pick<
		CalendarEvent,
		| "routineId"
		| "availabilityBehavior"
		| "recurrenceRule"
		| "location"
		| "description"
		| "accent"
		| "externalSync"
	>
>;

/**
 * A new entry made inside a routine (the lane's quick-add): what joining the routine gives an entry
 * ({@link joinRoutine}) — a blank one holds nobody else's time, so it takes the routine's behaviour —
 * and the routine's cadence, which a new entry takes as its own, as it does on joining in the modal.
 */
export function routineSeed(routine: Routine): EntrySeed {
	return {
		routineId: routine.id,
		availabilityBehavior: routine.behavior,
		...(routine.recurrenceRule ? { recurrenceRule: routine.recurrenceRule } : {}),
	};
}

/**
 * Taking an entry out of its routine also gives back what the routine lent it: an entry that left its
 * time open, held it tentatively or marked it time off holds it as Busy again, so the routine's
 * behaviour goes with the routine (Decisions #441, #701).
 */
export function leaveRoutine(event: CalendarEvent): EntryOrganisation {
	const lent = event.availabilityBehavior && event.availabilityBehavior !== "disruptive";
	return {
		routineId: null,
		...(lent ? { availabilityBehavior: "disruptive" } : {}),
	};
}

/**
 * Where a passive routine's inspector points: Session Services on the marketplace, on the routine's
 * own words. A person who keeps "Spanish" open on their week is the audience for a Spanish tutor.
 */
export function sessionServicesHref(routine: Routine): string {
	const q = new URLSearchParams({ q: routine.name, category: "services", model: "session" });
	return `/explore?${q.toString()}`;
}
