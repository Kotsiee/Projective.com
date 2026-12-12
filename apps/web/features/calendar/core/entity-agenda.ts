import { type CalendarEvent, entryClassOf } from "@projective/types/scheduling";

/**
 * entity-agenda — the pure rules behind a team's or business's calendar chrome (Decisions #403, #725):
 * which of the two kinds of thing an entry is, which project (or the entity itself) it belongs to,
 * the one status a dated item carries, and what its row's menu offers.
 *
 * An entity's calendar is the union of its projects' calendars plus, since #725, its own private
 * entries. The panel's Events tab lists it in two folding sections — **Milestones & deadlines**, the
 * dated points delivery is measured by, and **Sessions & meetings**, the time people spend together —
 * because on a console that is the first question asked of it, where `/calendar`'s lane splits a
 * person's agenda by routine instead. The header's filter narrows the same two kinds, and by project.
 *
 * Pure: no DOM, no signals, no preact.
 */

// #region The scope
/** One project the entity's calendar reads, by its `prj-` slug, with the title its group is headed by. */
export interface EntityCalendarProject {
	id: string;
	title: string;
}

/**
 * What every region of a team's or business's calendar needs to know about the entity (Decision #725),
 * handed to each by the server resolvers: who it is, the projects its union reads, and whether the
 * viewer may author its own entries (`manage_calendar`).
 */
export interface EntityCalendarScope {
	kind: "team" | "business";
	handle: string;
	name: string;
	/** The console page the calendar lives on — the base of a copied entry link. */
	path: string;
	projects: readonly EntityCalendarProject[];
	/** The viewer holds `manage_calendar` here. The Dev Context Switcher may override it. */
	canAuthor: boolean;
}

/** The group key of the entity's own entries — the ones no project carries. */
export const OWN_GROUP = "own";

/**
 * Whether the authoring controls are drawn: the viewer's real `manage_calendar`, or the Dev Context
 * Switcher's `calendarAuthoring` in its place (spelled out here because the seam reads the DOM and
 * cannot load under `deno test`). Drawing grants nothing: RLS still refuses a write the viewer cannot
 * make.
 */
export function effectiveAuthoring(
	canAuthor: boolean,
	sim: "auto" | "manager" | "member" | undefined,
): boolean {
	if (sim === "manager") return true;
	if (sim === "member") return false;
	return canAuthor;
}
// #endregion

// #region Kinds
/** The two kinds an entity calendar's entries fall into. */
export type EntityKindGroup = "dates" | "sessions";

/** The kinds, in the order the panel lists them and the filter offers them. */
export const ENTITY_KIND_GROUPS: readonly EntityKindGroup[] = ["dates", "sessions"];

/** What each kind is called, as a section heading and a filter choice. */
export const ENTITY_KIND_LABEL: Readonly<Record<EntityKindGroup, string>> = {
	dates: "Milestones & deadlines",
	sessions: "Sessions & meetings",
};

/**
 * Which kind an entry is: a deadline or milestone, or any point in time (a reminder), is a date;
 * everything that occupies time — a sync, a session, a booking, a general event — is a session.
 */
export function entityKindOf(
	event: Pick<CalendarEvent, "kind" | "start" | "end">,
): EntityKindGroup {
	if (event.kind === "deadline" || event.kind === "milestone") return "dates";
	return entryClassOf(event) === "reminder" ? "dates" : "sessions";
}

/** Which kinds are on the page, in {@link ENTITY_KIND_GROUPS} order — the filter offers only these. */
export function kindGroupsOnPage(events: readonly CalendarEvent[]): EntityKindGroup[] {
	const present = new Set(events.map(entityKindOf));
	return ENTITY_KIND_GROUPS.filter((g) => present.has(g));
}
// #endregion

// #region Projects
/** The project an entry belongs to, or {@link OWN_GROUP} for the entity's own. */
export function projectKeyOf(event: Pick<CalendarEvent, "projectId">): string {
	return event.projectId ?? OWN_GROUP;
}

/** One group of rows: a project, or the entity's own entries. */
export interface ProjectGroup<T> {
	key: string;
	label: string;
	rows: T[];
}

/** The label a group is headed by: the entity's name for its own, else the project's title. */
export function projectLabel(
	key: string,
	scope: Pick<EntityCalendarScope, "name" | "projects">,
): string {
	if (key === OWN_GROUP) return scope.name;
	return scope.projects.find((p) => p.id === key)?.title ?? "Project";
}

/**
 * Group rows by project, keeping each group's rows in the order given and ordering the groups by
 * their first row. The entity's own entries lead, because they are what the console itself owns.
 */
export function groupByProject<T extends Pick<CalendarEvent, "projectId">>(
	rows: readonly T[],
	scope: Pick<EntityCalendarScope, "name" | "projects">,
): ProjectGroup<T>[] {
	const groups = new Map<string, ProjectGroup<T>>();
	for (const row of rows) {
		const key = projectKeyOf(row);
		let group = groups.get(key);
		if (!group) {
			group = { key, label: projectLabel(key, scope), rows: [] };
			groups.set(key, group);
		}
		group.rows.push(row);
	}
	return [...groups.values()].sort((a, b) =>
		Number(b.key === OWN_GROUP) - Number(a.key === OWN_GROUP)
	);
}

/**
 * The Project filter's options: every project with something on the page, the entity's own first,
 * then in the order the scope lists the projects.
 */
export function projectsOnPage(
	events: readonly CalendarEvent[],
	scope: Pick<EntityCalendarScope, "name" | "projects">,
): { value: string; label: string }[] {
	const present = new Set(events.map(projectKeyOf));
	const out: { value: string; label: string }[] = [];
	if (present.has(OWN_GROUP)) out.push({ value: OWN_GROUP, label: scope.name });
	for (const p of scope.projects) {
		if (present.has(p.id)) out.push({ value: p.id, label: p.title });
	}
	// A project the union carries that the console's detail does not name still gets a choice.
	for (const key of present) {
		if (key !== OWN_GROUP && !out.some((o) => o.value === key)) {
			out.push({ value: key, label: projectLabel(key, scope) });
		}
	}
	return out;
}
// #endregion

// #region Status
/** The one lifecycle status a row carries, as a `Tag` reads it. */
export interface EntryStatus {
	label: string;
	severity: "danger" | "warning" | "secondary";
}

/**
 * The status a dated item shows beside its due date, or `null` when it has none worth a container
 * (§B.11: only a lifecycle status earns one): Cancelled, Overdue once a deadline or milestone has
 * passed, Tentative while it is only pencilled in. A session's time range says enough on its own.
 */
export function entryStatusOf(
	event: Pick<CalendarEvent, "kind" | "start" | "end" | "status">,
	now: number,
): EntryStatus | null {
	if (event.status === "cancelled") return { label: "Cancelled", severity: "secondary" };
	if (entityKindOf(event) !== "dates") return null;
	if (event.end < now && (event.kind === "deadline" || event.kind === "milestone")) {
		return { label: "Overdue", severity: "danger" };
	}
	if (event.status === "tentative") return { label: "Tentative", severity: "warning" };
	return null;
}
// #endregion

// #region The row's menu
/** Where an entry's project opens: its engagement's page, by its `prj-` slug. */
export function projectHrefOf(event: Pick<CalendarEvent, "projectId">): string | null {
	return event.projectId ? `/projects/${event.projectId}` : null;
}

/** The address that opens this entry on this calendar: the console page with `?event=`. */
export function entryLinkOf(path: string, eventId: string): string {
	return `${path}?${new URLSearchParams({ event: eventId }).toString()}`;
}

/** The rows an entity entry's menu offers, in order. */
export type EntityRowAction = "view" | "edit" | "project" | "copy" | "delete";

/**
 * What an entry's menu offers on an entity calendar: View details always; Edit and Delete for one of
 * the entity's own entries the viewer may author; Open project for an entry that has one; Copy link
 * always. A row the entry cannot honour is left out, never drawn disabled (UI gate 11).
 */
export function entityRowActions(
	event: Pick<CalendarEvent, "projectId" | "viewerIsHost" | "viewerIsMember">,
	canAuthor: boolean,
): EntityRowAction[] {
	const own = !event.projectId && event.viewerIsMember === true;
	const editable = own && canAuthor && event.viewerIsHost === true;
	return [
		"view",
		...(editable ? ["edit" as const] : []),
		...(event.projectId ? ["project" as const] : []),
		"copy",
		...(editable ? ["delete" as const] : []),
	];
}
// #endregion

// #region The selected day
/** The entries that touch the zoned day starting at `dayStart` (inclusive) and ending at `dayEnd`. */
export function entriesOnDay<T extends Pick<CalendarEvent, "start" | "end">>(
	events: readonly T[],
	dayStart: number,
	dayEnd: number,
): T[] {
	return events
		.filter((e) =>
			e.start < dayEnd && (e.end > dayStart || (e.end === e.start && e.start >= dayStart))
		)
		.sort((a, b) => a.start - b.start);
}
// #endregion
