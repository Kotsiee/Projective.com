import type { CalendarEvent, CalendarPage, SchedulingViewer } from "@projective/types/scheduling";
import { redactEventForViewer } from "@projective/types/scheduling";

/**
 * entity-calendar — the PURE half of a team's or business's console Calendar (Decision #308): which
 * projects it reads, and how their pages fold into one.
 *
 * An entity calendar is mostly the union of the calendars of the entity's projects, each read by
 * `readProjectCalendar` AS the viewer, so RLS decides which projects, meetings and deadlines exist for
 * them exactly as it does on `/projects/[id]/calendar`. Beside them sit the entity's OWN entries
 * (Decision #725): private events and reminders on its own schedule, tied to no project, which only
 * its active members read and only a member holding `manage_calendar` adds, edits or removes. Nothing
 * here reads; `live-calendar.ts` does the reads and hands the pages and entries here.
 */

// #region Params
/** The entity whose own schedule an entity calendar reads (Decision #725). */
export interface EntityCalendarOwner {
	kind: "team" | "business";
	/** The entity's row uuid, from the console's own detail read, never from a request. */
	id: string;
}

/** What an entity calendar is read for. */
export interface EntityCalendarParams {
	/**
	 * The entity's projects, by `prj-` slug — taken from the console's own detail read, never from a
	 * request. Duplicates and blanks are tolerated; {@link entityProjectIds} normalises them.
	 */
	projectIds: readonly string[];
	/** The entity's handle — the page's `projectId` (see `CalendarPageSchema`). */
	ref: string;
	/** The page title, e.g. the entity's name. */
	title: string;
	/**
	 * The entity itself, when its own entries belong on the page and the page says whether the reader
	 * may add one. Left out, the page is its projects' union alone, and nobody may add to it.
	 */
	owner?: EntityCalendarOwner;
}

/**
 * The most projects one entity calendar reads. Each project is a handful of round trips, and an
 * entity with more live engagements than this is paging its work elsewhere; the console's detail
 * read lists the live ones first.
 */
export const ENTITY_CALENDAR_PROJECTS_MAX = 40;

/** How many project calendars are read at once. */
export const ENTITY_CALENDAR_CONCURRENCY = 4;

/** The projects to read: trimmed, de-duplicated case-insensitively, in order, capped. */
export function entityProjectIds(
	ids: readonly string[],
	max: number = ENTITY_CALENDAR_PROJECTS_MAX,
): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const raw of ids) {
		const id = raw.trim();
		const key = id.toLowerCase();
		if (!id || seen.has(key)) continue;
		seen.add(key);
		out.push(id);
		if (out.length >= max) break;
	}
	return out;
}
// #endregion

// #region Pool
/**
 * `run` over `items` with at most `limit` in flight, answers in input order. A rejection rejects the
 * whole map — an entity calendar missing one project's events without saying so would be passed off
 * as the whole schedule.
 */
export async function mapPooled<T, R>(
	items: readonly T[],
	limit: number,
	run: (item: T) => Promise<R>,
): Promise<R[]> {
	const out: R[] = new Array(items.length);
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const at = next++;
			out[at] = await run(items[at]);
		}
	};
	const width = Math.max(1, Math.min(limit, items.length));
	await Promise.all(Array.from({ length: width }, worker));
	return out;
}
// #endregion

// #region Merge
/** What the merged page is stamped with beyond its events. */
export interface EntityCalendarMeta {
	ref: string;
	title: string;
	/** The reader's zone — the zone every project page was drawn in. */
	timezone: string;
	now: number;
	/** Whether the reader may add the entity's own entries: they manage its calendar. */
	canCreate?: boolean;
}

/**
 * One of the entity's own entries, seated for a reader who is one of its members (Decision #725): a
 * party to it, as every member is, and its host only when they manage the calendar, whoever made it.
 * A member who does not manage it is not offered its guests' addresses either.
 */
export function seatEntityEvent(event: CalendarEvent, manages: boolean): CalendarEvent {
	const { canEmailGuests: _withheld, ...rest } = event;
	return manages
		? { ...event, viewerIsMember: true, viewerIsHost: true }
		: { ...rest, viewerIsMember: true, viewerIsHost: false };
}

/**
 * Seat every row among `events` that is an entity's own entry: one with no engagement, on a schedule
 * in `seats` (schedule id → whether the reader manages it). Every other event passes through as it is.
 */
export function seatEntityEvents(
	events: readonly CalendarEvent[],
	rows: ReadonlyMap<string, { schedule_id: string | null; project_id: string | null }>,
	seats: ReadonlyMap<string, boolean>,
): CalendarEvent[] {
	if (seats.size === 0) return [...events];
	return events.map((event) => {
		const row = rows.get(event.id);
		const manages = row && !row.project_id && row.schedule_id
			? seats.get(row.schedule_id)
			: undefined;
		return manages === undefined ? event : seatEntityEvent(event, manages);
	});
}

function clampText(text: string, max: number): string {
	return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** One project's event as the union shows it: owned by its project, linked to it, labelled with it. */
function entityEvent(event: CalendarEvent, page: CalendarPage): CalendarEvent {
	const project = page.title;
	return {
		...event,
		projectId: page.projectId,
		href: event.href ?? clampText(`/projects/${page.projectId}/calendar`, 400),
		meta: clampText(event.meta ? `${project} · ${event.meta}` : project, 160),
	};
}

/**
 * Fold the entity's own entries and the visible projects' pages into the entity's one page. Pure.
 *
 * - An event is kept once, by id: the first to carry it owns it, the entity's own entries before any
 *   page (a project read twice under two spellings of its slug cannot double an entry).
 * - The entity's own entries are its own: they carry no `projectId`, no project link and no project
 *   in their meta line, and keep the seating they came with ({@link seatEntityEvent}).
 * - Every project event is stamped with its `projectId`, links to its project when it had no link of
 *   its own, and its meta line leads with the project's title — on a grid of several engagements,
 *   "Stage deadline" alone does not say whose.
 * - The viewer is the client only when they are the client of every project on it (a business's
 *   console); a page with no project says `false`.
 * - `canCreate` is the reader's to say (`meta.canCreate`): a new entry is the entity's own, never a
 *   project's, and only a member who manages its calendar may add one.
 */
export function mergeEntityCalendar(
	pages: readonly CalendarPage[],
	meta: EntityCalendarMeta,
	own: readonly CalendarEvent[] = [],
): CalendarPage {
	const seen = new Set<string>();
	const events: CalendarEvent[] = [];
	for (const event of own) {
		if (seen.has(event.id)) continue;
		seen.add(event.id);
		events.push(event);
	}
	for (const page of pages) {
		for (const event of page.events) {
			if (seen.has(event.id)) continue;
			seen.add(event.id);
			events.push(entityEvent(event, page));
		}
	}
	events.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
	return {
		scope: "entity",
		projectId: clampText(meta.ref, 120) || "entity",
		channelId: null,
		title: clampText(meta.title, 160),
		timezone: meta.timezone,
		viewerIsClient: pages.length > 0 && pages.every((p) => p.viewerIsClient),
		canCreate: meta.canCreate === true,
		events,
		now: meta.now,
	};
}

/**
 * The entity page as `viewer` receives it: every event through the privacy projection
 * (`redactEventForViewer`), keeping the project the union stamped on it. A project deadline, or a
 * meeting the reader sits outside of, is cut to the public fields, and those do not list
 * `projectId`. On this page the project is the union's own attribution, of an engagement RLS let the
 * reader read and already named by the event's `meta` and `href`, so keeping it says nothing new —
 * and without it the page cannot group the entry under its project or open that project.
 */
export function projectEntityPage(page: CalendarPage, viewer: SchedulingViewer): CalendarPage {
	return {
		...page,
		events: page.events.map((event) => {
			const shown = redactEventForViewer(event, viewer);
			return event.projectId && !shown.projectId ? { ...shown, projectId: event.projectId } : shown;
		}),
	};
}
// #endregion
