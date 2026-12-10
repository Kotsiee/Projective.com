import {
	addDays,
	civilParts,
	dateInZone,
	type IsoDate,
	parseIsoDate,
	wallClockInZone,
	zonedSpan,
} from "./civil.ts";
import { expandIcsSeries } from "./ics-recurrence.ts";
import { ENTRY_BATCH_MAX } from "./scheduling.ts";

/**
 * scheduling.series-edit — what an edit to a repeating entry does to its rows (Decision #712).
 *
 * A series is a MASTER row carrying the rule (its own start is DTSTART) and one row per later
 * occurrence, at most {@link ENTRY_BATCH_MAX} in all, laid down by the scheduling service: the database
 * never expands a rule. An edit made on any occurrence reaches the whole series, or detaches that one
 * occurrence. This module is the pure half of both. It reads the series as it stands, and answers the
 * rows to keep (each with its new times), the rows to take off, and the slots to fill. The
 * `scheduling.write_series` door then writes that in one transaction.
 *
 * **A date or time moved on one occurrence moves every occurrence by the same amount.** The anchor
 * moves by the same number of days and takes the new time of day, and the rule moves with it: each
 * `BYDAY` weekday turns by the shift, and `BYMONTHDAY`, `BYMONTH` and `UNTIL` follow the new anchor.
 * Times are wall-clock in the schedule's zone, so a 09:00 series stays at 09:00 across a DST change.
 *
 * **Gaps are dates.** An occurrence detached, or taken off on its own, leaves a gap: a civil date in the
 * schedule's zone, on which the series lays nothing (RFC 5545 EXDATE, kept as
 * `events.recurrence_exdates` on the master). A date survives a change of time, and moves with the
 * series when it shifts. A series never repeats twice in a day, so a date names one occurrence.
 *
 * **Rows keep their ids.** Each row stays on the slot its own date moved to, so its room, alerts and
 * address survive. Rows left over fill the slots left over in order, and only then is a row archived
 * or a slot inserted.
 */

// #region Model
/** A row of a series as it stands. */
export interface SeriesRowRef {
	id: string;
	/** Its start, epoch ms. */
	start: number;
}

/** A series as the service reads it before an edit. */
export interface SeriesState {
	/** The master: the row that carries the rule. */
	anchorId: string;
	/** DTSTART, the master's own start, epoch ms. */
	anchorStart: number;
	/** The master was taken off on its own, so the series lays nothing on DTSTART. */
	anchorArchived: boolean;
	rule: string;
	/** The gaps already recorded on the master. */
	exdates: readonly IsoDate[];
	/** The occurrences on the calendar: the master while it is live, and every live later one. */
	live: readonly SeriesRowRef[];
	/** Later occurrences taken off on their own: archived and still linked, so each is a gap too. */
	gaps: readonly SeriesRowRef[];
}

/** An edit made on one occurrence. */
export interface SeriesEdit {
	/** The occurrence it was made on. */
	id: string;
	/** Where that occurrence started before the edit. */
	was: number;
	start: number;
	end: number;
	/** A whole-day entry, whose end is counted in days rather than in hours. */
	allDay?: boolean;
	/** The rule from now on: absent keeps the series' own, moved with any shift; `null` stops it. */
	rule?: string | null;
}

/** A row's times as the plan writes them. */
export interface SeriesSlot {
	id: string;
	start: number;
	end: number;
}

/** A new occurrence's times. */
export interface SeriesSpan {
	start: number;
	end: number;
}

/** What an edit writes. */
export type SeriesPlan =
	| {
		/** The series continues, every occurrence edited alike. */
		mode: "series";
		anchorId: string;
		rule: string;
		exdates: IsoDate[];
		/** The master first (its times are DTSTART's even while archived), then the kept occurrences. */
		keep: SeriesSlot[];
		/** Rows with no slot any more: taken off the calendar. */
		archive: string[];
		/** Rows no longer linked to the master: the archived ones, and every gap (now a date). */
		unlink: string[];
		/** Slots with no row: laid down as new occurrences. */
		insert: SeriesSpan[];
		/** The rule runs on past the occurrences one series lays down. */
		clipped: boolean;
	}
	| {
		/** The series stops repeating: the edited occurrence stays, alone, and every other goes. */
		mode: "stop";
		anchorId: string;
		keep: SeriesSlot;
		archive: string[];
		unlink: string[];
	}
	| {
		/** The edited occurrence leaves the series and stands alone; the series keeps a gap for it. */
		mode: "detach";
		anchorId: string;
		keep: SeriesSlot;
		exdates: IsoDate[];
	};

/** Why a series could not be planned. */
export interface SeriesRefusal {
	message: string;
}
// #endregion

// #region Dates and rules
const DAY_MS = 86_400_000;
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
/** How far ahead an open-ended series is laid out: past the batch cap for every cadence offered. */
const SERIES_HORIZON_DAYS = 4 * 366;

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: IsoDate, to: IsoDate): number {
	const a = civilParts(from);
	const b = civilParts(to);
	return Math.round(
		(Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / DAY_MS,
	);
}

/** `UNTIL`'s date (`YYYYMMDD`, with or without a time), moved by `days`. */
function shiftUntil(value: string, days: number): string {
	const m = /^(\d{4})(\d{2})(\d{2})(.*)$/.exec(value);
	const date = m ? parseIsoDate(`${m[1]}-${m[2]}-${m[3]}`) : null;
	if (!m || !date) return value;
	return `${addDays(date, days).replaceAll("-", "")}${m[4]}`;
}

/**
 * The rule of a series moved by `days`, anchored on `anchor` (the new DTSTART date): each plain `BYDAY`
 * weekday turns by the shift, a single `BYMONTHDAY` and `BYMONTH` become the anchor's own, and `UNTIL`
 * moves with it. An ordinal weekday (`2TU`) and a list of month days are left as they are: the composer
 * writes neither.
 */
export function shiftRule(rule: string, days: number, anchor: IsoDate): string {
	if (days === 0) return rule;
	const { day, month } = civilParts(anchor);
	return rule.split(";").map((segment) => {
		const eq = segment.indexOf("=");
		if (eq < 0) return segment;
		const name = segment.slice(0, eq).toUpperCase();
		const value = segment.slice(eq + 1);
		if (name === "BYDAY") {
			const codes = value.split(",");
			if (!codes.every((c) => WEEKDAYS.includes(c.toUpperCase() as (typeof WEEKDAYS)[number]))) {
				return segment;
			}
			const turned = codes
				.map((c) =>
					(WEEKDAYS.indexOf(c.toUpperCase() as (typeof WEEKDAYS)[number]) + days % 7 + 7) % 7
				)
				.sort((a, b) => a - b)
				.map((wd) => WEEKDAYS[wd]);
			return `BYDAY=${[...new Set(turned)].join(",")}`;
		}
		if (name === "BYMONTHDAY" && /^\d{1,2}$/.test(value)) return `BYMONTHDAY=${day}`;
		if (name === "BYMONTH" && /^\d{1,2}$/.test(value)) return `BYMONTH=${month}`;
		if (name === "UNTIL") return `UNTIL=${shiftUntil(value, days)}`;
		return segment;
	}).join(";");
}

function untilDate(raw: string): IsoDate | null {
	const m = /^(\d{4})(\d{2})(\d{2})/.exec(raw);
	return m ? parseIsoDate(`${m[1]}-${m[2]}-${m[3]}`) : null;
}

/**
 * The occurrence starts of `rule` from DTSTART (`date` at `minute` past midnight in `tz`), at most
 * `cap` of them, DTSTART first. The same expansion a create lays down (`seriesOf` on the client).
 */
export function seriesStarts(
	rule: string,
	date: IsoDate,
	minute: number,
	tz: string,
	cap = ENTRY_BATCH_MAX,
): { starts: number[]; clipped: boolean } | SeriesRefusal {
	const expansion = expandIcsSeries({
		rule,
		startsOn: date,
		instantOn: (d) => zonedSpan(d, minute, minute, tz).startsAt,
		until: (raw) => {
			const d = untilDate(raw);
			return d ? { date: d, ms: zonedSpan(d, 0, 1440, tz).endsAt - 1 } : null;
		},
		window: { from: date, to: addDays(date, SERIES_HORIZON_DAYS) },
	});
	if (!expansion.ok) return { message: `That repeat can’t be laid out: ${expansion.message}` };
	return {
		starts: expansion.starts.slice(0, cap),
		clipped: expansion.clipped || expansion.starts.length > cap,
	};
}
// #endregion

// #region Plans
/** The end an occurrence starting at `start` takes: the edited one's length, or its days. */
function endsFor(edit: SeriesEdit, tz: string): (start: number) => number {
	if (!edit.allDay) {
		const length = Math.max(0, edit.end - edit.start);
		return (start) => start + length;
	}
	const days = Math.max(1, daysBetween(dateInZone(edit.start, tz), dateInZone(edit.end, tz)));
	return (start) => zonedSpan(addDays(dateInZone(start, tz), days), 0, 0, tz).startsAt;
}

/**
 * An edit made on one occurrence, carried to the whole series: every occurrence takes the edit, and
 * a shift of day or time moves them all (see the module note). With `rule: null` the series stops,
 * and only the edited occurrence stays.
 */
export function planSeriesEdit(
	state: SeriesState,
	edit: SeriesEdit,
	tz: string,
	cap = ENTRY_BATCH_MAX,
): SeriesPlan | SeriesRefusal {
	const children = state.live.filter((r) => r.id !== state.anchorId);
	if (edit.rule === null) {
		const own = edit.id === state.anchorId;
		return {
			mode: "stop",
			anchorId: state.anchorId,
			keep: { id: edit.id, start: edit.start, end: edit.end },
			archive: state.live.map((r) => r.id).filter((id) => id !== edit.id),
			unlink: own ? [...children, ...state.gaps].map((r) => r.id) : [edit.id],
		};
	}

	const shift = daysBetween(dateInZone(edit.was, tz), dateInZone(edit.start, tz));
	const { minute } = wallClockInZone(edit.start, tz);
	const anchorDate = addDays(dateInZone(state.anchorStart, tz), shift);
	const kept = edit.rule === undefined || edit.rule === state.rule;
	const rule = kept ? shiftRule(state.rule, shift, anchorDate) : edit.rule as string;
	const gaps = new Set(
		[...state.exdates, ...state.gaps.map((g) => dateInZone(g.start, tz))].map((d) =>
			addDays(d, shift)
		),
	);

	const laid = seriesStarts(rule, anchorDate, minute, tz, cap);
	if ("message" in laid) return laid;
	const endOf = endsFor(edit, tz);
	const dtstart = zonedSpan(anchorDate, minute, minute, tz).startsAt;

	// The master is DTSTART for good; the later slots are what the rule lays after it, less the gaps.
	const open = laid.starts.filter((s) => s !== dtstart && !gaps.has(dateInZone(s, tz)));
	const byDate = new Map(open.map((s) => [dateInZone(s, tz), s]));
	const taken = new Set<number>();
	const placed = new Map<string, number>();
	const ordered = [...children].sort((a, b) => a.start - b.start);
	for (const row of ordered) {
		const slot = byDate.get(addDays(dateInZone(row.start, tz), shift));
		if (slot !== undefined && !taken.has(slot)) {
			placed.set(row.id, slot);
			taken.add(slot);
		}
	}
	const spare = open.filter((s) => !taken.has(s));
	const left: string[] = [];
	for (const row of ordered) {
		if (placed.has(row.id)) continue;
		const slot = spare.shift();
		if (slot === undefined) left.push(row.id);
		else placed.set(row.id, slot);
	}

	return {
		mode: "series",
		anchorId: state.anchorId,
		rule,
		exdates: [...gaps].sort(),
		keep: [
			{ id: state.anchorId, start: dtstart, end: endOf(dtstart) },
			...ordered.filter((r) => placed.has(r.id)).map((r) => {
				const start = placed.get(r.id) as number;
				return { id: r.id, start, end: endOf(start) };
			}),
		],
		archive: left,
		unlink: [...left, ...state.gaps.map((g) => g.id)],
		insert: spare.map((start) => ({ start, end: endOf(start) })),
		clipped: laid.clipped,
	};
}

/**
 * A standalone entry taking its first cadence: it becomes the master, at the time it was saved with,
 * and the rule's later occurrences are laid after it.
 */
export function planFirstCadence(
	entry: SeriesSlot,
	rule: string,
	tz: string,
	allDay = false,
	cap = ENTRY_BATCH_MAX,
): SeriesPlan | SeriesRefusal {
	return planSeriesEdit(
		{
			anchorId: entry.id,
			anchorStart: entry.start,
			anchorArchived: false,
			rule,
			exdates: [],
			live: [{ id: entry.id, start: entry.start }],
			gaps: [],
		},
		{ id: entry.id, was: entry.start, start: entry.start, end: entry.end, allDay, rule },
		tz,
		cap,
	);
}

/**
 * One occurrence leaving its series to stand alone, with the edit it was saved with. The series keeps
 * a gap on the date the occurrence held, so no later edit to the series lays it down again. The master
 * itself leaves as the others do: the door moves the series onto an archived copy of it, whose own
 * date is then never laid.
 */
export function planDetach(state: SeriesState, edit: SeriesEdit, tz: string): SeriesPlan {
	const own = edit.id === state.anchorId;
	const gap = dateInZone(edit.was, tz);
	return {
		mode: "detach",
		anchorId: state.anchorId,
		keep: { id: edit.id, start: edit.start, end: edit.end },
		exdates: own || state.exdates.includes(gap)
			? [...state.exdates].sort()
			: [...state.exdates, gap].sort(),
	};
}
// #endregion
