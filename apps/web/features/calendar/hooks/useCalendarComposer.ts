import { type Signal, useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { CalendarComposeRequest, CalendarRange } from "@projective/ui/calendar";
import {
	type CalendarEvent,
	type CalendarEventKind,
	type EntryFields,
	type EntryOwner,
	type EntryReminder,
	type EntryRoom,
	pickedAccent,
	type Routine,
} from "@projective/types/scheduling";
import type { ImportBatch } from "../core/import-plan.ts";
import { blankEvent, eventStack } from "../core/event-view.ts";
import {
	eventsForRange,
	firstOccurrence,
	inSeries,
	seriesKey,
	spreadDaily,
} from "../core/event-series.ts";
import { seriesOf } from "../core/event-recurrence.ts";
import { entryEditable } from "../core/calendar-authoring.ts";
import { roomOf } from "../core/meeting-link.ts";
import { type EntryOrganisation, type EntrySeed, organisedPatch } from "../core/routine-view.ts";
import { type EntryEdit, type EntryReach, ScheduleService } from "../core/ScheduleService.ts";
import { type DebouncedWrites, debouncedWrites } from "../core/debounced-writes.ts";
import type { CalendarResult } from "../types/results.ts";

/**
 * The fields of an entry its host's write carries — what `scheduling.events` stores. Its routine and
 * behaviour always travel, because `null` is how a routine is left, and the door writes nothing for
 * a row that already says so. A rule travels only on a series' master; an edit reads one only under its
 * {@link EntryReach}.
 */
function fieldsOf(e: CalendarEvent): EntryFields {
	return {
		title: e.title,
		kind: e.kind,
		start: e.start,
		end: e.end,
		allDay: e.allDay,
		location: e.location,
		description: e.description,
		externalSync: e.externalSync,
		availabilityBehavior: e.availabilityBehavior ?? "disruptive",
		routineId: e.routineId ?? null,
		accent: pickedAccent(e.accent),
		recurrenceRule: e.recurrenceRule,
	};
}

/**
 * A colour write: the fields the door requires as the entry stands, and its accent. Its routine,
 * behaviour and rule are left out, which the door reads as "leave them as they are", so a colour can
 * never undo an organise still in flight.
 */
function accentFieldsOf(e: CalendarEvent): EntryFields {
	const { availabilityBehavior: _b, routineId: _r, recurrenceRule: _rule, ...rest } = fieldsOf(e);
	return rest;
}

/** How long a colour, a behaviour or a routine must stay put before it is saved (Decision #441). */
const SETTLE_MS = 500;

/** One series' organise, as it waits: the entry it was asked on and every change merged since. */
interface OrganiseWrite {
	eventId: string;
	change: EntryOrganisation;
}

/** Options for {@link useCalendarComposer}. */
export interface CalendarComposerOptions {
	/** The events the page arrived with. */
	initial: readonly CalendarEvent[];
	/** What a blank entry is minted as. */
	kind: CalendarEventKind;
	/** The display timezone, read when a range becomes entries. */
	timezone: () => string;
	/** Told the server's own words when a persisted write is refused. */
	onRefuse?: (message: string) => void;
	/**
	 * The entries are the viewer's own and every create, edit, move and delete is written through
	 * {@link ScheduleService} (`/calendar`): applied at once, then swapped for the server's copy or
	 * taken back with the server's reason. Absent, every write stays session-local.
	 */
	persist?: boolean;
	/**
	 * The team or business whose own calendar a create writes to (Decision #725). Absent, a create goes
	 * on the caller's own. Edits, moves and deletes need none: the server finds the entry's calendar.
	 */
	owner?: EntryOwner | null;
}

/** One calendar body's entries, draft, composer round trip and modal handlers. */
export interface CalendarComposer {
	/** The session's entries — the page's, plus everything created or moved here. */
	events: Signal<CalendarEvent[]>;
	/** The entry being composed in the full modal; it is not on the grid yet. */
	draft: Signal<CalendarEvent | null>;
	/** The way back into the engine's composer from a minimised modal (`CalendarProps.compose`). */
	compose: Signal<CalendarComposeRequest | null>;
	/** The entry the modal stack's top frame names: the draft, an entry, or one of `extra`. */
	resolve(top: { id: string } | null, extra?: readonly CalendarEvent[]): CalendarEvent | null;
	/** `CalendarProps.onQuickCreate` — a daily range commits one entry per day. */
	quickCreate(range: CalendarRange, title: string): void;
	/**
	 * `CalendarProps.onExpandCreate` — a daily range opens on its first day and keeps the series. `kind`
	 * mints something other than the composer's own kind (a Reminder from the lane), and `seed` starts
	 * the blank in a routine, on its behaviour and cadence (the lane's routine add, `routineSeed`).
	 */
	expandCreate(
		range: CalendarRange,
		title: string,
		kind?: CalendarEventKind,
		seed?: EntrySeed,
	): void;
	moveEvent(event: CalendarEvent, range: CalendarRange): void;
	openEvent(event: CalendarEvent): void;
	close(): void;
	/** `EventModal.onMinimise` — fold the modal back into the composer, series and all. */
	minimise(event: CalendarEvent): void;
	/**
	 * `EventModal.onSubmit` — a new daily entry is laid onto every day of its series, a repeating one
	 * onto the occurrences of its rule (`seriesOf`). An edit to an entry in a series reaches as far as
	 * `reach` says, the whole series when it says nothing (Decision #712).
	 */
	submit(event: CalendarEvent, reach?: EntryReach): void;
	/**
	 * Save an entry as it stands, leaving its room alone: an in-place edit from the inspector, which on an
	 * entry in a series reaches the whole series.
	 */
	update(event: CalendarEvent): void;
	/**
	 * Save the viewer's own alerts for an entry, any seat's. `null` follows their default. On the host's
	 * own entry in a series they reach every occurrence.
	 */
	setReminders(event: CalendarEvent, reminders: EntryReminder[] | null): void;
	/**
	 * Move an entry and its whole series into or out of a routine, or set whether they hold time: drawn
	 * at once, saved once the series has stayed put for a moment, and put back with the server's reason.
	 */
	organise(event: CalendarEvent, change: EntryOrganisation): void;
	/**
	 * Draw an entry in another colour at once, and save the last of a quick run of picks. An entry in a
	 * series is recoloured with its whole series.
	 */
	recolour(event: CalendarEvent, accent: string | null): void;
	serverUpdate(event: CalendarEvent): void;
	/** A server write took this entry off the calendar: drop it here, writing nothing. */
	serverRemove(id: string): void;
	/** Take an entry off the calendar, closing it if it is the one open. */
	remove(id: string): void;
	/**
	 * Lay an import down as the host's own entries (Decision #442): each batch through the event
	 * door in order, each new routine created before the first batch that joins it, and every saved
	 * entry drawn as its batch lands. Stops at the first refusal and says how far it got.
	 */
	importBatches(
		batches: readonly ImportBatch[],
		onProgress?: (done: number, total: number) => void,
	): Promise<ImportOutcome>;
}

/** How an import went: what was saved, and the refusal that stopped it, if one did. */
export interface ImportOutcome {
	/** Entries saved. */
	created: number;
	/** Entries the import set out to save. */
	total: number;
	/** The routines it created. */
	routines: Routine[];
	/** The server's words when a batch was refused; absent when everything was saved. */
	message?: string;
}

/**
 * The create, move and open flow every calendar body shares — `/calendar`, a project's and a
 * channel's calendar, and the schedule pages — so a composer commit, a multi-day or daily range from
 * the Month view, a minimise round trip and a submit mean the same thing on each of them.
 *
 * Writes persist where `persist` says so (`/calendar`, Decision #328 (a)) and are session-local
 * elsewhere; RSVP and reschedule round trips reach the server through `serverUpdate`.
 */
export function useCalendarComposer(opts: CalendarComposerOptions): CalendarComposer {
	const events = useSignal<CalendarEvent[]>([...opts.initial]);
	const draft = useSignal<CalendarEvent | null>(null);
	const compose = useSignal<CalendarComposeRequest | null>(null);
	const series = useRef<CalendarRange | null>(null);
	const optsRef = useRef(opts);
	optsRef.current = opts;

	const mint = (range: CalendarRange) => blankEvent(range, optsRef.current.kind);

	function close(): void {
		eventStack.close();
		draft.value = null;
		series.current = null;
	}

	function refuse(message: string | undefined): void {
		optsRef.current.onRefuse?.(message ?? "That change could not be saved.");
	}

	/** Lay new entries on, then swap them for the server's copies — or take them back off. */
	function create(
		made: CalendarEvent[],
		room?: EntryRoom | null,
		reminders?: EntryReminder[] | null,
	): void {
		events.value = [...events.value, ...made];
		if (!optsRef.current.persist) return;
		const pending = new Set(made.map((e) => e.id));
		const owner = optsRef.current.owner ?? null;
		void ScheduleService.create(made.map(fieldsOf), room, reminders, owner).then((res) => {
			const rest = events.peek().filter((e) => !pending.has(e.id));
			events.value = res.ok && res.data ? [...rest, ...res.data.events] : rest;
			if (!res.ok) refuse(res.message);
		});
	}

	/**
	 * Fold the rest of an edit's answer into `list`: the other rows it re-read replace or join theirs,
	 * and the rows it took off go (Decision #712).
	 */
	function absorb(
		list: readonly CalendarEvent[],
		answer?: Omit<EntryEdit, "event">,
	): CalendarEvent[] {
		const answered = answer?.series ?? [];
		const gone = new Set(answer?.removed ?? []);
		const rows = new Map(answered.map((e) => [e.id, e]));
		const known = new Set(list.map((e) => e.id));
		return [
			...list.filter((e) => !gone.has(e.id)).map((e) => rows.get(e.id) ?? e),
			...answered.filter((e) => !known.has(e.id)),
		];
	}

	/**
	 * Replace one entry, then keep the server's copy — or put the previous one back. `laid` are the later
	 * occurrences a first cadence draws at once (Decision #711); the server's own rows replace them, or
	 * a refusal takes them away. The rest of a series the edit reached comes back with the answer.
	 * shortcut: an edit to an entry whose create is still in flight (a `draft-` id) is refused and
	 * rolled back; queue it behind the create if that ever shows up in practice.
	 */
	function apply(
		next: CalendarEvent,
		write: () => Promise<CalendarResult<EntryEdit>>,
		laid: readonly CalendarEvent[] = [],
	): void {
		const before = events.peek().find((e) => e.id === next.id);
		if (!before) return;
		events.value = [...events.value.map((e) => (e.id === next.id ? next : e)), ...laid];
		if (!optsRef.current.persist) return;
		const pending = new Set(laid.map((e) => e.id));
		void write().then((res) => {
			const kept = res.ok && res.data ? res.data.event : before;
			const rest = events.peek().filter((e) => !pending.has(e.id));
			events.value = absorb(
				rest.map((e) => (e.id === next.id ? kept : e)),
				res.ok ? res.data : undefined,
			);
			if (!res.ok) refuse(res.message);
		});
	}

	/**
	 * Save an entry that exists, as far as `reach` says (Decision #712). An entry in a series reaches the
	 * whole series unless told otherwise; its working copy may carry the series' rule, which the grid
	 * does not draw on an occurrence, and one leaving its series is drawn alone at once. One that stood
	 * alone and now carries a rule takes its first cadence (Decision #711): its later occurrences are laid
	 * out here as a create's are (`seriesOf`), so the grid shows them before the server's rows replace them.
	 */
	function change(next: CalendarEvent, room?: EntryRoom | null, reach?: EntryReach): void {
		const stored = events.peek().find((e) => e.id === next.id);
		if (!stored) return;
		const series = inSeries(stored);
		const first = !series && !!next.recurrenceRule && reach?.scope !== "occurrence";
		const how: EntryReach | undefined = reach ??
			(series
				? { scope: "series" }
				: first
				? { scope: "series", rule: next.recurrenceRule }
				: undefined);
		const laid = first ? seriesOf(next, optsRef.current.timezone()).events.slice(1) : [];
		// The grid draws the rule where the row keeps it: on a master its own, on an occurrence its series'.
		const shown = !series
			? next
			: how?.scope === "occurrence"
			? { ...next, recurrenceRule: undefined, recurrenceParentId: undefined, seriesRule: undefined }
			: stored.recurrenceRule
			? next
			: {
				...next,
				recurrenceRule: undefined,
				seriesRule: next.recurrenceRule ?? stored.seriesRule,
			};
		apply(shown, () => ScheduleService.update(next.id, fieldsOf(next), room, how), laid);
	}

	// #region Settled writes
	/** Each entry's accent before a run of picks began, for a refused save to go back to. */
	const accentBefore = useRef(new Map<string, string | undefined>());
	/** Each series' rows before a run of organising began. */
	const organiseBefore = useRef(new Map<string, CalendarEvent[]>());
	const writers = useRef<
		{ accent: DebouncedWrites<string | null>; organise: DebouncedWrites<OrganiseWrite> } | null
	>(null);
	if (!writers.current) {
		writers.current = {
			accent: debouncedWrites<string | null>({
				ms: SETTLE_MS,
				merge: (_waiting, next) => next,
				send: saveAccent,
			}),
			organise: debouncedWrites<OrganiseWrite>({
				ms: SETTLE_MS,
				merge: (waiting, next) => ({
					eventId: next.eventId,
					change: { ...waiting.change, ...next.change },
				}),
				send: saveOrganise,
			}),
		};
	}
	const accentWrites = writers.current.accent;
	const organiseWrites = writers.current.organise;

	/** A server row, keeping the colour of one whose own pick is still waiting to be saved. */
	function adopt(server: CalendarEvent, local: CalendarEvent): CalendarEvent {
		return writers.current?.accent.pending(local.id) ? { ...server, accent: local.accent } : server;
	}

	/** The rows one colour pick paints: the entry, and on an entry in a series every loaded occurrence. */
	function paintedBy(entry: CalendarEvent): (e: CalendarEvent) => boolean {
		const key = seriesKey(entry);
		const series = inSeries(entry);
		return (e) => e.id === entry.id || (series && seriesKey(e) === key);
	}

	function saveAccent(id: string, accent: string | null): void {
		const current = events.peek().find((e) => e.id === id);
		if (!current) {
			accentBefore.current.delete(id);
			return;
		}
		const painted = paintedBy(current);
		const series = inSeries(current);
		const fields = accentFieldsOf({ ...current, accent: accent ?? undefined });
		const reach: EntryReach | undefined = series ? { scope: "series" } : undefined;
		void ScheduleService.update(id, fields, undefined, reach).then((res) => {
			const waiting = writers.current?.accent.pending(id) ?? false;
			const rows = events.peek().filter(painted);
			if (res.ok && res.data) {
				const saved = res.data.event.accent;
				if (waiting) {
					for (const e of rows) accentBefore.current.set(e.id, saved);
					return;
				}
				for (const e of rows) accentBefore.current.delete(e.id);
				events.value = absorb(
					events.peek().map((e) => (painted(e) ? { ...e, accent: saved } : e)),
					series ? res.data : undefined,
				);
				return;
			}
			if (!waiting) {
				const back = new Map(rows.map((e) => [e.id, accentBefore.current.get(e.id)]));
				for (const e of rows) accentBefore.current.delete(e.id);
				events.value = events.peek().map((e) =>
					back.has(e.id) ? { ...e, accent: back.get(e.id) } : e
				);
			}
			refuse(res.message);
		});
	}

	function saveOrganise(key: string, write: OrganiseWrite): void {
		void ScheduleService.organise({ eventId: write.eventId, ...write.change }).then((res) => {
			const waiting = writers.current?.organise.pending(key) ?? false;
			const held = organiseBefore.current.get(key) ?? [];
			if (res.ok && res.data) {
				const rows = new Map(res.data.events.map((e) => [e.id, e]));
				if (waiting) {
					organiseBefore.current.set(key, held.map((e) => rows.get(e.id) ?? e));
					return;
				}
				organiseBefore.current.delete(key);
				events.value = events.peek().map((e) => {
					const row = rows.get(e.id);
					return row ? adopt(row, e) : e;
				});
				return;
			}
			if (!waiting) {
				organiseBefore.current.delete(key);
				// Only what this write moved goes back, so a colour picked meanwhile stands.
				const back = new Map(held.map((e) => [e.id, e]));
				events.value = events.peek().map((e) => {
					const was = back.get(e.id);
					return was
						? {
							...e,
							routineId: was.routineId,
							availabilityBehavior: was.availabilityBehavior,
						}
						: e;
				});
			}
			refuse(res.message);
		});
	}

	// A write still settling is sent as the surface goes, rather than lost with it.
	useEffect(() => {
		const flush = () => {
			writers.current?.accent.flush();
			writers.current?.organise.flush();
		};
		globalThis.addEventListener("pagehide", flush);
		return () => {
			globalThis.removeEventListener("pagehide", flush);
			flush();
		};
	}, []);
	// #endregion

	return {
		events,
		draft,
		compose,
		resolve(top, extra = []) {
			if (!top) return null;
			const d = draft.value;
			if (d && d.id === top.id) return d;
			return events.value.find((e) => e.id === top.id) ??
				extra.find((e) => e.id === top.id) ?? null;
		},
		quickCreate(range, title) {
			draft.value = null;
			create(eventsForRange(range, title, optsRef.current.timezone(), mint));
		},
		expandCreate(range, title, kind, seed) {
			const daily = range.daily ? range : null;
			const at = daily ? firstOccurrence(range, optsRef.current.timezone()) : range;
			const blank = { ...(kind ? blankEvent(at, kind) : mint(at)), ...seed, title };
			series.current = daily;
			draft.value = blank;
			eventStack.open("event", blank.id, { mode: "create" });
		},
		moveEvent(event, range) {
			// A drag moves the one tile it holds, so an occurrence leaves its series (Decision #712).
			const reach: EntryReach | undefined = inSeries(event) ? { scope: "occurrence" } : undefined;
			change({ ...event, start: range.start, end: range.end }, undefined, reach);
		},
		openEvent(event) {
			draft.value = null;
			series.current = null;
			eventStack.open("event", event.id, { mode: "view" });
		},
		close,
		minimise(event) {
			const range = series.current ??
				{ start: event.start, end: event.end, allDay: event.allDay };
			compose.value = { range, title: event.title };
			close();
		},
		submit(event, reach) {
			const room = roomOf(event);
			if (events.value.some((e) => e.id === event.id)) {
				change(event, room, reach);
				draft.value = null;
				return;
			}
			const tz = optsRef.current.timezone();
			create(
				event.recurrenceRule
					? seriesOf(event, tz).events
					: series.current
					? spreadDaily(event, series.current, tz)
					: [event],
				room,
				event.reminders,
			);
			close();
		},
		update(event) {
			change(event);
		},
		setReminders(event, reminders) {
			const stored = events.peek().find((e) => e.id === event.id);
			// The host's own series: the alerts reach every occurrence, through the edit door.
			if (stored && inSeries(stored) && optsRef.current.persist && entryEditable(stored)) {
				change({ ...stored, reminders }, undefined, { scope: "series", reminders });
				return;
			}
			apply({ ...event, reminders }, () => ScheduleService.setReminders(event.id, reminders));
		},
		organise(event, change) {
			const key = seriesKey(event);
			const before = events.peek();
			if (!organiseBefore.current.has(key)) {
				organiseBefore.current.set(key, before.filter((e) => seriesKey(e) === key));
			}
			events.value = before.map((e) =>
				seriesKey(e) === key ? { ...e, ...organisedPatch(change) } : e
			);
			organiseWrites.schedule(key, { eventId: event.id, change });
		},
		recolour(event, accent) {
			const current = events.peek().find((e) => e.id === event.id);
			if (!current) return;
			const painted = paintedBy(current);
			if (optsRef.current.persist) {
				for (const e of events.peek()) {
					if (painted(e) && !accentBefore.current.has(e.id)) {
						accentBefore.current.set(e.id, e.accent);
					}
				}
			}
			events.value = events.peek().map((e) =>
				painted(e) ? { ...e, accent: accent ?? undefined } : e
			);
			if (!optsRef.current.persist) return;
			accentWrites.schedule(event.id, accent);
		},
		serverUpdate(event) {
			events.value = events.value.map((e) => (e.id === event.id ? event : e));
		},
		serverRemove(id) {
			if (eventStack.top.peek()?.id === id) close();
			events.value = events.value.filter((e) => e.id !== id);
		},
		remove(id) {
			if (eventStack.top.peek()?.id === id) close();
			const gone = events.peek().find((e) => e.id === id);
			if (!gone) return;
			events.value = events.value.filter((e) => e.id !== id);
			if (!optsRef.current.persist) return;
			void ScheduleService.remove(id).then((res) => {
				if (res.ok) return;
				events.value = [...events.peek(), gone];
				refuse(res.message);
			});
		},
		async importBatches(batches, onProgress) {
			const total = batches.reduce((n, b) => n + b.entries.length, 0);
			const routines: Routine[] = [];
			if (!optsRef.current.persist) {
				return {
					created: 0,
					total,
					routines,
					message: "This calendar can’t keep imported events.",
				};
			}
			const made = new Map<string, Routine>();
			let created = 0;
			for (const batch of batches) {
				let entries = batch.entries;
				const draft = batch.routine;
				if (draft) {
					let routine = made.get(draft.key);
					if (!routine) {
						const res = await ScheduleService.createRoutine({
							name: draft.name,
							behavior: draft.behavior,
						});
						if (!res.ok || !res.data) {
							return {
								created,
								total,
								routines,
								message: res.message ?? `The routine “${draft.name}” could not be created.`,
							};
						}
						routine = res.data.routine;
						made.set(draft.key, routine);
						routines.push(routine);
					}
					const id = routine.id;
					const behavior = routine.behavior;
					entries = entries.map((e) => ({ ...e, routineId: id, availabilityBehavior: behavior }));
				}
				const res = await ScheduleService.create(entries, batch.room);
				if (!res.ok || !res.data) {
					return { created, total, routines, message: res.message ?? "The import stopped." };
				}
				events.value = [...events.peek(), ...res.data.events];
				created += entries.length;
				onProgress?.(created, total);
			}
			return { created, total, routines };
		},
	};
}
