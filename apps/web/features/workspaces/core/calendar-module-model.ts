import type {
	CalendarEvent,
	CalendarPage,
	SchedulePage,
	SchedulingTarget,
} from "@projective/types/scheduling";
import { kindCopy, type WorkspaceDetail, type WorkspaceKind } from "@projective/types/workspace";
import type {
	EntityCalendarProject,
	EntityCalendarScope,
} from "@features/calendar/core/entity-agenda.ts";

/**
 * calendar-module-model — the pure decisions behind a console's Calendar module (Decisions #308, #725):
 * which projects the entity calendar is the union of, the scope every region of it is handed, the
 * sentences each state reads, and where a write on one of its events is addressed.
 *
 * The calendar is the union of the entity's projects' own calendars, read as the viewer
 * (`ScheduleBackendService.entityCalendar`), plus the entity's own private entries. A project's entry
 * is created on its project's calendar, and answered and rescheduled from here exactly as there,
 * because every write is addressed to that project. The entity's own entries are authored here by a
 * holder of `manage_calendar`.
 */

// #region Projects
/**
 * The projects an entity's calendar reads, by `prj-` slug: the detail's projects (a team's delivered
 * work, a business's commissions) and, for a team, the projects of its live stage assignments. In
 * order, each once.
 */
export function entityCalendarProjectIds(
	ws: Pick<WorkspaceDetail, "projects" | "engagements">,
): string[] {
	const ids = [
		...ws.projects.map((p) => p.id),
		...(ws.engagements ?? []).map((e) => e.projectSlug),
	];
	return [...new Set(ids.filter((id) => id.length > 0))];
}

/**
 * The scope every region of the entity's calendar is handed (Decision #725): the entity, the console
 * page it lives on, the projects its union reads with the titles their groups are headed by (a team's
 * engagements fill in what its delivered list lacks), and whether the viewer holds `manage_calendar`.
 */
export function entityCalendarScope(
	ws: Pick<
		WorkspaceDetail,
		"kind" | "handle" | "name" | "projects" | "engagements" | "viewerCapabilities"
	>,
	path: string,
): EntityCalendarScope {
	const projects = new Map<string, EntityCalendarProject>();
	for (const p of ws.projects) if (p.id) projects.set(p.id, { id: p.id, title: p.title });
	for (const e of ws.engagements ?? []) {
		if (!projects.has(e.projectSlug)) {
			projects.set(e.projectSlug, { id: e.projectSlug, title: e.title });
		}
	}
	return {
		kind: ws.kind,
		handle: ws.handle,
		name: ws.name,
		path,
		projects: [...projects.values()],
		canAuthor: ws.viewerCapabilities.includes("manage_calendar"),
	};
}
// #endregion

// #region View
/** What the Calendar module says to one viewer of one entity. */
export interface EntityCalendarView {
	/** The module's lead sentence. */
	note: string;
	/** The sentence for an entity with nothing scheduled in the window the grid opens on. */
	emptyNote: string;
	/** The sentence for a calendar that could not be read. */
	failedNote: string;
	/** What a holder of `manage_calendar` is told beside the empty note: how to add the entity's own. */
	authorNote: string;
}

/** The facts the view is derived from — the console detail's own. */
export interface EntityCalendarFacts {
	kind: WorkspaceKind;
	name: string;
	/** How many projects the calendar was read across. */
	projectCount: number;
}

/** The Calendar module's view for one entity. */
export function entityCalendarView(facts: EntityCalendarFacts): EntityCalendarView {
	const noun = kindCopy(facts.kind).noun;
	const work = facts.kind === "business" ? "has commissioned" : "is delivering";
	return {
		note: facts.projectCount === 0
			? `Meetings, stage due dates and ticket deadlines from every project ${facts.name} ${work} gather here.`
			: `Meetings, stage due dates and ticket deadlines across the ${facts.projectCount} ${
				facts.projectCount === 1 ? "project" : "projects"
			} ${facts.name} ${work}, with ${facts.name}'s own events and reminders.`,
		emptyNote: facts.projectCount === 0
			? `This ${noun} has no projects yet, so nothing is scheduled.`
			: "Nothing you can see is scheduled on these projects.",
		failedNote: `${facts.name}'s calendar couldn't be read just now. Try again in a moment.`,
		authorNote: `Double-click a time to add an event or reminder only ${facts.name}'s members see.`,
	};
}
// #endregion

// #region Chrome
/**
 * The entity's calendar as the `/calendar` chrome reads it — the lane, the bands and the panel all take
 * a `SchedulePage` (Decision #403). The events, zone, title and clock are the union's own; there is no
 * availability layer, owner, booking, preferences or routines, because an entity's union has none.
 */
export function entityAgendaPage(page: CalendarPage): SchedulePage {
	return {
		scope: "entity",
		title: page.title,
		subtitle: null,
		timezone: page.timezone,
		ownerHandle: null,
		viewerCanBook: false,
		availability: { rules: [], blackouts: [] },
		events: page.events,
		now: page.now,
	};
}
// #endregion

// #region Writes
/**
 * Where an RSVP or a reschedule of `event` is addressed: its own project's calendar, which the server
 * re-resolves it through. `null` for an entry the union could not attribute to a project — it then
 * offers no write at all rather than one the server would refuse.
 */
export function entityEventTarget(
	event: Pick<CalendarEvent, "projectId">,
): Omit<SchedulingTarget, "eventId"> | null {
	return event.projectId ? { scope: "project", projectId: event.projectId, channelId: null } : null;
}
// #endregion
