import { signal, untracked } from "@preact/signals";
import {
	CALENDAR_ZOOM_DEFAULT,
	calendarStateAt,
	calendarTime,
	calendarZoomFor,
	DEFAULT_PPH,
	MONTH_WEEKS_DEFAULT,
} from "@projective/ui/calendar";
import type {
	CalendarViewMode,
	CalendarZoomMode,
	EventPopoverAnchor,
	EventPopoverState,
} from "@projective/ui/calendar";
import { PX_PER_DAY_DEFAULT } from "@projective/ui/gantt";
import type {
	CalendarEvent,
	CalendarInspectMode,
	EntryClass,
	EntryReminder,
	Routine,
	SchedulePage,
	SchedulingTarget,
} from "@projective/types/scheduling";
import { awaitsAnswer, entryClassOf, isDeclinedInvitation } from "@projective/types/scheduling";
import { LocalKeys } from "@web/utils/storage-keys.ts";
import {
	contextDrawerOpen,
	contextPanelDocked,
	contextPanelInflow,
} from "@web/features/shell/core/context-panel-state.ts";
import {
	type CalendarAddress,
	dateFocus,
	hiddenClassesFor,
	timelineScaleOf,
} from "./calendar-address.ts";
import { withEventParam, withInvitationsFilter, withRoutineParam } from "./event-deep-link.ts";
import { type EventFocus, eventStack, type EventTab } from "./event-view.ts";
import { gridEvents } from "./grid-marks.ts";
import { type EntryOrganisation, type EntrySeed, routineSeed } from "./routine-view.ts";
import type { CalendarImportPreview } from "./calendar-import.ts";
import { type EntityKindGroup, entityKindOf, projectKeyOf } from "./entity-agenda.ts";

/**
 * calendar-state — the cross-island bridge for the `/calendar` hub, and for a team's or business's
 * Calendar module, which wears the same chrome ({@link CalendarSurface}).
 *
 * The surface is FOUR hydration roots, not one: the shell resolves the lane, the header band and the
 * footer band above the route (they render in the frame, outside the page body), so the mini-month,
 * the period trail, the view switch and the grid are four separate Preact trees that cannot pass
 * props to each other. A module-level signal is the seam the rest of the codebase already uses for
 * exactly this — the board's footer↔body bridge, the submissions review bridge, the wallet's
 * `wallet-state`.
 *
 * Everything here is CLIENT view state. Nothing in this module fetches, decides access, or holds a
 * figure the server computed: the page payload itself travels as an SSR prop and is republished into
 * {@link calendarPage} by the body island so the lane and the bands can read the same data the grid
 * is drawing, rather than fetching it a second time and drifting.
 */

// #region The surface
/**
 * Which calendar the chrome frames: the reader's own agenda (`/calendar`), or a team's or business's
 * union of its projects' calendars (`/teams/:h/calendar`, `/businesses/:h/calendar`, Decision #308).
 * The same lane, bands and panel serve both; the server hands each region its surface as a prop.
 */
export type CalendarSurface = "personal" | "entity";

/**
 * Where an answer to `event` is addressed: the agenda itself, or on an entity's calendar the entry's
 * own project, where the server re-resolves it — the address `entityEventTarget` gives the entity
 * body's modal. `null` for an entry the union could not attribute, which then offers no answer.
 */
export function answerTargetFor(
	surface: CalendarSurface,
	event: Pick<CalendarEvent, "projectId">,
): Omit<SchedulingTarget, "eventId"> | null {
	if (surface === "personal") return { scope: "personal" };
	return event.projectId ? { scope: "project", projectId: event.projectId, channelId: null } : null;
}
// #endregion

// #region The page
/**
 * The agenda every region reads.
 *
 * Published by the BODY island, which owns the fetch: one reader, one refetch, one answer. A lane
 * that fetched its own copy would show an upcoming list built from a different response than the
 * grid beside it, and the two would disagree the moment a write landed.
 */
export const calendarPage = signal<SchedulePage | null>(null);
// #endregion

// #region Navigation
/** Day · Week · Month · Timeline. Driven by the footer rig's view control, at every width. */
export const calendarView = signal<CalendarViewMode>("week");

/**
 * Where the calendar axis sits: 0 is Month at its widest, 1 is Day at its deepest (`@projective/ui/
 * calendar` `core/zoom.ts`). The footer's slider and the grid's Ctrl+wheel move it; the engine
 * writes every zoom it makes back here, so the two never disagree.
 */
export const calendarZoom = signal<number>(CALENDAR_ZOOM_DEFAULT);

/** The timeline's scale, px per day — the slider's axis while the Timeline is showing. */
export const timelineZoom = signal<number>(PX_PER_DAY_DEFAULT);

/**
 * "Snap zoom to intervals" — on by default. On, a released Ctrl+wheel or pinch settles on the ruler's
 * nearest mark and the ruler drags tick to tick; off, the zoom stays exactly where the reader let go.
 */
export const calendarSnapZoom = signal(true);

/** Set the snap preference and remember it for the next visit. */
export function setCalendarSnapZoom(on: boolean): void {
	calendarSnapZoom.value = on;
	if (typeof localStorage === "undefined") return;
	try {
		localStorage.setItem(LocalKeys.CALENDAR_SNAP_ZOOM, String(on));
	} catch { /* no-op */ }
}

/**
 * Restore the reader's last view and zoom.
 *
 * The APP owns these, not the engine: `/calendar` drives the engine through its `view` and `zoom`
 * props, and an engine that also restored them from its own `storageKey` would be a second owner
 * writing over the first on the very next effect. A calendar view is re-derived from the zoom, so
 * the two stored values can never name different views.
 *
 * Client only, and deliberately not read at module scope: this module is imported during SSR, where
 * `localStorage` does not exist and where module state is shared across every request in the
 * process — seeding a shared signal from one reader's storage would hand it to the next.
 */
export function restoreCalendarView(address: CalendarAddress = {}): void {
	if (typeof localStorage === "undefined") return;
	try {
		calendarSnapZoom.value = localStorage.getItem(LocalKeys.CALENDAR_SNAP_ZOOM) !== "false";
		const timeline = Number(localStorage.getItem(LocalKeys.CALENDAR_TIMELINE_ZOOM));
		if (!address.zoom && timeline > 0) timelineZoom.value = timeline;
		// The address names the view (Decision #413): the stored one is only the reader's default.
		if (address.view) return;
		const stored = localStorage.getItem(LocalKeys.CALENDAR_VIEW);
		const zoom = localStorage.getItem(LocalKeys.CALENDAR_ZOOM);
		const u = zoom === null ? NaN : Number(zoom);
		if (Number.isFinite(u) && u >= 0 && u <= 1) {
			calendarZoom.value = u;
		} else if (stored === "day" || stored === "week" || stored === "month") {
			calendarZoom.value = zoomForView(stored);
		}
		calendarView.value = stored === "timeline"
			? "timeline"
			: calendarStateAt(calendarZoom.value).view;
	} catch { /* storage unavailable — the default view is a fine answer */ }
}

function zoomForView(view: "day" | "week" | "month"): number {
	return calendarZoomFor({ view, pph: DEFAULT_PPH, weeks: MONTH_WEEKS_DEFAULT });
}

/** Remember the current view for the next visit. Never throws: a full quota is not an error here. */
export function persistCalendarView(view: CalendarViewMode): void {
	if (typeof localStorage === "undefined") return;
	try {
		localStorage.setItem(LocalKeys.CALENDAR_VIEW, view);
	} catch { /* no-op */ }
}

let zoomPersist: ReturnType<typeof setTimeout> | null = null;

/** Remember both zoom axes, on a trailing debounce: a drag or a wheel burst writes dozens a second. */
export function persistCalendarZoom(): void {
	if (typeof localStorage === "undefined") return;
	if (zoomPersist !== null) clearTimeout(zoomPersist);
	zoomPersist = setTimeout(() => {
		zoomPersist = null;
		try {
			localStorage.setItem(LocalKeys.CALENDAR_ZOOM, String(calendarZoom.peek()));
			localStorage.setItem(LocalKeys.CALENDAR_TIMELINE_ZOOM, String(timelineZoom.peek()));
		} catch { /* no-op */ }
	}, 200);
}

/**
 * Show one view by name, at its own zoom: the empty-area menu's View. Both signals move together, so
 * the ruler, the header's trail and the grid agree on the press.
 */
export function showCalendarView(view: CalendarViewMode): void {
	calendarView.value = view;
	if (view !== "timeline") calendarZoom.value = zoomForView(view);
}

/** Switch between the calendar and the timeline; the calendar returns at the view its zoom names. */
export function setCalendarMode(mode: CalendarZoomMode): void {
	calendarView.value = mode === "timeline" ? "timeline" : calendarStateAt(calendarZoom.peek()).view;
}

/**
 * The focused instant the reader has MOVED to — written by the mini-month, the header's trail and the
 * grid's own scroll — or `0` until they have moved at all. Read it through {@link focusedAt}.
 *
 * It starts at zero rather than at a clock reading because this module is also imported during SSR,
 * where module state is shared by every request the process renders: a signal seeded from one
 * request's clock would open the next reader on the previous reader's week.
 */
export const calendarFocus = signal<number>(0);

/**
 * Bumped by the header band's Go to now. The grid centres its live now-line on each new value
 * (`CalendarProps.present`); the band moves {@link calendarFocus} to now in the same press, so a reader
 * on another week travels there first.
 */
export const calendarPresent = signal(0);

/**
 * The instant the surface is focused on: the reader's own position once they have moved it, else the
 * page's own `now` — the server's clock at the moment it read the agenda.
 *
 * Every region reads this with the page it was handed, so the lane, both bands and the grid open on
 * the SAME instant in the first byte and again on hydration (the page is the same object on both
 * sides), and the event modal measures "Upcoming in 3 hours" against the same clock the server used
 * to decide what is open. `Date.now()` is reached only when there is no page at all.
 */
export function focusedAt(
	page: SchedulePage | null | undefined,
	address?: CalendarAddress,
): number {
	if (calendarFocus.value) return calendarFocus.value;
	if (ON_SERVER && address?.date && page) return dateFocus(address.date, page.timezone);
	return page?.now || Date.now();
}

/**
 * Which period the header band prints.
 *
 * A pure function over the engine's OWN zoned-time matrix (`calendarTime`), not a value the grid
 * publishes. It was a published signal first, and that was wrong twice: the band and the grid are
 * separate hydration roots, so the label was empty at SSR and flipped to the real week on hydration —
 * a visible flash on the one control that says which week you are looking at — and the "single
 * implementation" it was protecting is `calendarTime` itself, which the band can simply call.
 */
export function periodLabelFor(view: CalendarViewMode, focusMs: number, tz: string): string {
	if (view === "day") return calendarTime.fmtFullDate(focusMs, tz);
	// The Gantt's axis has no fixed period; the trail names the month the viewport is centred in.
	if (view === "month" || view === "timeline") return calendarTime.fmtMonthYear(focusMs, tz);
	const days = calendarTime.weekDays(focusMs, tz);
	return `${calendarTime.fmtDayLabel(days[0], tz)} – ${calendarTime.fmtDayLabel(days[6], tz)}`;
}

/**
 * The focus one period on from `from` — the header trail's Previous / Next, on either page.
 *
 * Through `calendarTime`, the engine's OWN zoned-date matrix, rather than millisecond arithmetic: a
 * day is 23 or 25 hours twice a year and a month is not 30 days, so a local `+ 7 * 86_400_000` would
 * drift the trail off the week the grid is drawing on exactly the days it matters. A Gantt step is a
 * week: its axis is continuous, and a month jump would leap past the viewport at every zoom but the
 * widest.
 */
export function shiftedFocus(
	view: CalendarViewMode,
	from: number,
	delta: number,
	tz: string,
): number {
	if (view === "day") return calendarTime.addZonedDays(from, delta, tz);
	if (view === "week" || view === "timeline") return calendarTime.addZonedDays(from, delta * 7, tz);
	return calendarTime.addZonedMonths(from, delta, tz);
}
// #endregion

// #region The address
/**
 * True while rendering on the server. There the address is read straight from each region's props,
 * because module state is shared by every request the process renders and must never carry one
 * reader's view into the next; on the client {@link installCalendarAddress} has already put it into
 * the shared signals, so the two renders agree.
 */
const ON_SERVER = typeof document === "undefined";

/** The address this page load installed, so a region hydrating after the first does not repeat it. */
let installedAddress: string | null = null;

/**
 * Put what the address names (Decision #413) into the shared view state. Called on the client by the
 * FIRST region to render, during that render and before anything reads the state — so every region,
 * the engine included, mounts on the addressed view, day, zoom and kind, and the engine's own zoom
 * sync has nothing to correct. A no-op on the server and for the regions after the first.
 */
export function installCalendarAddress(address: CalendarAddress, tz: string | null): void {
	if (ON_SERVER) return;
	const key = JSON.stringify(address);
	if (installedAddress === key) return;
	installedAddress = key;
	if (address.view) {
		calendarView.value = address.view;
		if (address.view !== "timeline") calendarZoom.value = zoomForView(address.view);
	}
	if (address.zoom) timelineZoom.value = timelineScaleOf(address.zoom);
	if (address.date && tz) calendarFocus.value = dateFocus(address.date, tz);
	hiddenClasses.value = hiddenClassesFor(address.kind);
}

/** Forget the installed address when the surface goes, so its next mount installs its own. */
export function releaseCalendarAddress(): void {
	installedAddress = null;
}

/** The view a region draws: the address's while rendering on the server, else the shared state. */
export function viewAt(address?: CalendarAddress): CalendarViewMode {
	return ON_SERVER && address?.view ? address.view : calendarView.value;
}

/** The calendar axis position, read as {@link viewAt} reads the view. */
export function calendarZoomAt(address?: CalendarAddress): number {
	return ON_SERVER && address?.view && address.view !== "timeline"
		? zoomForView(address.view)
		: calendarZoom.value;
}

/** The Timeline scale (px per day), read as {@link viewAt} reads the view. */
export function timelineZoomAt(address?: CalendarAddress): number {
	return ON_SERVER && address?.zoom ? timelineScaleOf(address.zoom) : timelineZoom.value;
}

/** The Event · Reminder deny list, read as {@link viewAt} reads the view. */
export function hiddenClassesAt(address?: CalendarAddress): readonly EntryClass[] {
	return ON_SERVER && address?.kind ? hiddenClassesFor(address.kind) : hiddenClasses.value;
}
// #endregion

// #region Narrowing
/** Find-in-calendar. Narrows the lane's upcoming list AND the grid — one control, one effect. */
export const calendarQuery = signal("");

/**
 * Invitations Only (`?filter=invitations`): the grid and the list narrow to what is waiting on the
 * reader's answer. Seeded from the address by the body on mount, never at module scope, which every
 * request shares during SSR.
 */
export const invitationsOnly = signal(false);

/** Turn Invitations Only on or off, and say so in the address, so a reload lands on it. */
export function setInvitationsOnly(on: boolean): void {
	invitationsOnly.value = on;
	const loc = globalThis.location;
	if (!loc) return;
	history.replaceState(history.state, "", withInvitationsFilter(loc.pathname, loc.search, on));
}

/** The invitations still waiting on the reader. One that has passed can no longer be answered. */
export function pendingInvitations(
	events: readonly CalendarEvent[],
	now: number,
): CalendarEvent[] {
	return events.filter((e) => awaitsAnswer(e) && e.end > now);
}

/** The entries fading off the calendar while their Decline is written. */
export const leavingEvents = signal<readonly string[]>([]);

/**
 * Source slugs the reader has switched OFF.
 *
 * A DENY list rather than an allow list, deliberately: a newly connected calendar must appear
 * without the reader having to go and tick it, and an allow list seeded from today's connections
 * would hide tomorrow's.
 *
 * **What a checkbox means, and why it is not "hide anything Google touches".** An occurrence is on
 * SEVERAL calendars at once — a stage sync lives here and is mirrored to Google — so each checkbox
 * is a LAYER switch, not an origin filter. Unticking one withdraws that calendar entirely: an entry
 * that is on no other surviving calendar disappears ({@link visibleEvents}), and an entry that is
 * also somewhere still ticked stays but stops claiming the withdrawn one ({@link sourceIsVisible},
 * which the grid's `renderSource` and the lane's rows both go through).
 *
 * The two alternatives were both wrong. Hiding an event when ANY of its calendars is off would
 * delete the reader's own work meetings the moment they quietened a noisy Google account, because
 * those meetings happen to be mirrored there. And the shipped behaviour — hide only when EVERY
 * calendar is off, and draw the marks regardless — made the control inert for every real provider:
 * `sourcesFor` puts `projective` on every derived event, so unticking Google hid 14 of 79
 * Google-marked entries and left the other 65 wearing the mark of a calendar the reader had just
 * switched off. The rule below is unchanged; suppressing the mark is what makes it legible.
 */
export const hiddenSources = signal<readonly string[]>([]);

/**
 * Which of Event · Reminder the reader has switched off. Same deny-list reasoning. The filter speaks
 * the two a person thinks in, not the nine a row stores: a `general` entry is either, depending on
 * whether it has a length, so a kind could not answer "only my reminders" (`entryClassOf`).
 */
export const hiddenClasses = signal<readonly EntryClass[]>([]);

/**
 * On a team's or business's calendar (Decision #725): the kinds the reader has narrowed to —
 * Milestones & deadlines, Sessions & meetings ({@link entityKindOf}) — as an ALLOW list, empty for
 * both, the way the `/projects` facets read. Empty on `/calendar`, where nothing writes it.
 */
export const shownKindGroups = signal<readonly EntityKindGroup[]>([]);

/**
 * On a team's or business's calendar: the projects the reader has narrowed to, by `prj-` slug, with
 * {@link OWN_GROUP} for the entity's own entries — an ALLOW list, empty for all of them.
 */
export const shownProjects = signal<readonly string[]>([]);

/** Toggle one member of a deny list, returning the new list. */
function toggle<T>(list: readonly T[], key: T): readonly T[] {
	return list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
}

/** Narrow to, or release, one kind on an entity calendar. */
export function toggleKindGroup(group: EntityKindGroup): void {
	shownKindGroups.value = toggle(shownKindGroups.value, group);
}

/** Narrow to, or release, one project on an entity calendar. */
export function toggleProject(key: string): void {
	shownProjects.value = toggle(shownProjects.value, key);
}

/** Show/hide one calendar's layer. */
export function toggleSource(slug: string): void {
	hiddenSources.value = toggle(hiddenSources.value, slug);
}

/**
 * Whether one calendar's provenance mark should still be drawn.
 *
 * The visible half of a layer switch: an entry held up by another calendar survives the filter, but
 * it must stop advertising the one the reader withdrew, or the control looks inert on every entry it
 * did not remove. Read by the grid's `renderSource` and by the lane's upcoming rows, so the two
 * stacks can never disagree about which marks belong on screen.
 */
export function sourceIsVisible(slug: string): boolean {
	return !hiddenSources.value.includes(slug);
}

/**
 * Narrow to ONE class, or clear when it is already the only one shown.
 *
 * The lane's quick row and the filter's Event type facet are two entry points onto ONE axis — the same
 * `hiddenClasses` deny list — rather than two competing filters, which is how `/messages` ended up
 * with two Starred controls 160px apart that behaved differently. The row is single-select because
 * the shared lane chrome names each toggle "Show {label} only", and a control whose accessible name
 * says `only` must actually mean it.
 */
export function showOnlyClass(entry: EntryClass, present: readonly EntryClass[]): void {
	const others = present.filter((c) => c !== entry);
	const hidden = hiddenClasses.value;
	const alreadySolo = others.length === hidden.length && others.every((c) => hidden.includes(c));
	hiddenClasses.value = alreadySolo ? [] : others;
}

/** The one class currently shown alone, or `null` when both are. `hidden` as {@link visibleEvents}. */
export function soleVisibleClass(
	present: readonly EntryClass[],
	hidden: readonly EntryClass[] = hiddenClasses.value,
): EntryClass | null {
	const visible = present.filter((c) => !hidden.includes(c));
	return visible.length === 1 ? visible[0] : null;
}

/**
 * Toggle one class in the lane filter's Event type facet, read the `/projects` way: no chip pressed
 * means both are shown, and pressing a chip narrows to it. Written onto the same {@link hiddenClasses}
 * deny list, so the quick row and this facet stay one axis.
 */
export function toggleShownClass(entry: EntryClass, present: readonly EntryClass[]): void {
	const shown = shownClasses(present);
	const next = shown.includes(entry) ? shown.filter((c) => c !== entry) : [...shown, entry];
	hiddenClasses.value = next.length === 0 || next.length === present.length
		? []
		: present.filter((c) => !next.includes(c));
}

/** The classes the Event type facet shows as pressed — none while nothing is narrowed. */
export function shownClasses(present: readonly EntryClass[]): EntryClass[] {
	const hidden = hiddenClasses.value;
	return hidden.length === 0 ? [] : present.filter((c) => !hidden.includes(c));
}

/**
 * Owner keys the reader has narrowed to — an ALLOW list, empty for everyone. Unlike the two deny
 * lists above, an owner is a person rather than a layer, and "only mine" is the question asked.
 */
export const shownOwners = signal<readonly string[]>([]);

/** The owner key of the entries the reader hosts. */
export const OWNER_SELF = "self";
/** The owner key of entries with no organiser on the payload (deadlines, external busy blocks). */
export const OWNER_NONE = "none";

/** Whose entry this is: the reader's own, an organiser's handle or name, or nobody named. */
export function ownerKeyOf(e: CalendarEvent): string {
	if (e.viewerIsHost === true) return OWNER_SELF;
	return e.organiser ? e.organiser.handle ?? e.organiser.name : OWNER_NONE;
}

/** Every owner on the page, the reader first, in first-seen order — the Owner facet's options. */
export function ownersOnPage(events: readonly CalendarEvent[]): { value: string; label: string }[] {
	const seen = new Map<string, string>();
	for (const e of events) {
		const key = ownerKeyOf(e);
		if (seen.has(key)) continue;
		seen.set(
			key,
			key === OWNER_SELF ? "You" : key === OWNER_NONE ? "No organiser" : e.organiser?.name ?? key,
		);
	}
	return [...seen].map(([value, label]) => ({ value, label }))
		.sort((a, b) => Number(b.value === OWNER_SELF) - Number(a.value === OWNER_SELF));
}

/** Toggle one owner in the allow list. */
export function toggleOwner(key: string): void {
	shownOwners.value = toggle(shownOwners.value, key);
}

/** The start · end date window as `[fromMs, toMs)`, or `null` for all time. */
export const dateRange = signal<readonly [number, number] | null>(null);

/**
 * The display preset the footer's left control picks: everything, only the open slots, only what is
 * scheduled (availability hidden, working-hours shading included), or only booked leave. A lens over
 * the agenda rather than a filter the reader assembles, so the Filter trigger does not count it.
 */
export type CalendarPreset = "all" | "availability" | "events" | "holidays";
export const calendarPreset = signal<CalendarPreset>("all");

/** The preset menu's options, in the order they are offered. */
export const PRESET_OPTIONS: readonly { value: CalendarPreset; label: string }[] = [
	{ value: "all", label: "Everything" },
	{ value: "availability", label: "Availability only" },
	{ value: "events", label: "Hide availability" },
	{ value: "holidays", label: "Booked holidays only" },
];

/** How many filter facets are narrowing — the Filter trigger's count, `?kind=` included (#413). */
export function activeFilterCount(address?: CalendarAddress): number {
	return Number(hiddenSources.value.length > 0) + Number(hiddenClassesAt(address).length > 0) +
		Number(shownOwners.value.length > 0) + Number(dateRange.value !== null) +
		Number(shownKindGroups.value.length > 0) + Number(shownProjects.value.length > 0);
}

/** Whether any narrowing is engaged — drives the filter control's engaged state. */
export function filtersEngaged(address?: CalendarAddress): boolean {
	return activeFilterCount(address) > 0;
}

/** Clear every filter facet. The search and the display preset are their own controls and stay. */
export function resetFilters(): void {
	hiddenSources.value = [];
	hiddenClasses.value = [];
	shownOwners.value = [];
	dateRange.value = null;
	shownKindGroups.value = [];
	shownProjects.value = [];
}

/**
 * The events a surface should draw, after search, every filter facet and the display preset.
 *
 * Pure and exported so the grid and the lane's upcoming list narrow IDENTICALLY. When they each held
 * their own predicate, a search term that matched a location narrowed one and not the other.
 *
 * An event survives the Calendars filter while ANY calendar it is on is still ticked — the layer
 * model {@link hiddenSources} sets out. An event with no `sources` at all is never hidden by it:
 * absence is "we do not know where this came from", and hiding it would make a legitimate entry
 * vanish for a reason the reader cannot see or undo.
 *
 * A declined invitation leaves every view here, and stays on the page: its link still opens it in the
 * inspector, where the answer can be changed. `invitations` and `classes` are for the first byte,
 * which has to be drawn from the address before the signals can have been seeded
 * ({@link hiddenClassesAt}).
 */
export function visibleEvents(
	events: readonly CalendarEvent[],
	invitations: boolean = invitationsOnly.value,
	classes: readonly EntryClass[] = hiddenClasses.value,
): CalendarEvent[] {
	const asked = invitations
		? new Set(pendingInvitations(events, calendarPage.peek()?.now ?? Date.now()).map((e) => e.id))
		: null;
	const q = calendarQuery.value.trim().toLowerCase();
	const sources = hiddenSources.value;
	const owners = shownOwners.value;
	const range = dateRange.value;
	const preset = calendarPreset.value;
	const kinds = shownKindGroups.value;
	const projects = shownProjects.value;
	return events.filter((e) => {
		if (asked ? !asked.has(e.id) : isDeclinedInvitation(e)) return false;
		if (classes.includes(entryClassOf(e))) return false;
		if (kinds.length > 0 && !kinds.includes(entityKindOf(e))) return false;
		if (projects.length > 0 && !projects.includes(projectKeyOf(e))) return false;
		if (preset === "availability" && e.kind !== "availability") return false;
		if (preset === "events" && e.kind === "availability") return false;
		if (preset === "holidays" && e.kind !== "holiday") return false;
		if (owners.length > 0 && !owners.includes(ownerKeyOf(e))) return false;
		if (range && (e.end < range[0] || e.start >= range[1])) return false;
		if (sources.length > 0 && e.sources && e.sources.length > 0) {
			if (e.sources.every((s) => sources.includes(s))) return false;
		}
		if (!q) return true;
		// A masked block has no title to search — matching on the one it is hiding would leak it
		// through the filter, so only its privacy-safe status and kind are searchable.
		const hay = e.masked
			? `${e.status ?? ""} ${e.kind}`
			: `${e.title} ${e.meta ?? ""} ${e.location ?? ""}`;
		return hay.toLowerCase().includes(q);
	});
}

/** Every source slug present on the page, in first-seen order — the filter's own option list. */
export function sourcesOnPage(events: readonly CalendarEvent[]): string[] {
	const seen: string[] = [];
	for (const e of events) {
		for (const s of e.sources ?? []) if (!seen.includes(s)) seen.push(s);
	}
	return seen;
}

/** Which of Event · Reminder are on the page, Event first — the quick row's and the facet's options. */
export function classesOnPage(events: readonly CalendarEvent[]): EntryClass[] {
	const present = new Set(events.map(entryClassOf));
	return (["event", "reminder"] as const).filter((c) => present.has(c));
}
// #endregion

// #region Selection and the cross-view flash
/**
 * The entry the reader picked — from the grid or from the lane's list. The right panel's Event tab
 * describes it, and the lane marks its row.
 */
export const selectedEventId = signal<string | null>(null);

/** One flash pulse aimed at the GRID: the engine centres and rings this entry while it is set. */
export const gridSpotlight = signal<string | null>(null);
/** One flash pulse aimed at the LANE: the list centres this row and glows it once. */
export const laneSpotlight = signal<string | null>(null);

/** How long a flash holds — the platform's `--dur-highlight`, so both views pulse for one beat. */
const FLASH_MS = 1800;

function pulse(target: typeof gridSpotlight, id: string): void {
	// Cleared first so the same entry picked twice still re-fires its subscribers.
	target.value = null;
	target.value = id;
	setTimeout(() => {
		if (target.peek() === id) target.value = null;
	}, FLASH_MS);
}

/**
 * What the right panel shows: one of its tabs, or (`event`) the entry or routine picked, which its Back
 * leaves. Month is the only tab on `/calendar`; a team's or business's calendar adds Events, the agenda
 * list its console lane has no room for.
 */
export type PanelView = "month" | "events" | "event";
/** A tab of the right panel. */
export type PanelTab = Exclude<PanelView, "event">;

/** What the right panel shows; Month until something is picked. */
export const panelTab = signal<PanelView>("month");

/** The tab a picked entry's Back returns to: the one the reader was on when they picked it. */
export const panelReturn = signal<PanelTab>("month");

/**
 * How a picked entry opens: the reader's setting, or the Dev Context Switcher's override of it.
 * Published by the body, which holds the page, for the lane to read.
 */
export const calendarInspectMode = signal<CalendarInspectMode>("panel");

/**
 * The popover a pick opens where the grid's own cannot: a lane row, a Month card. The grid's `directOpen`
 * covers the views that paint their own (`CalendarProps.directOpen`), and the body mounts one layer for
 * the rest, so a popover reads the same wherever the pick came from.
 */
export const inspectPopover = signal<EventPopoverState | null>(null);

/** Keep `?event=` on the entry in the inspector, so a reload or a pasted address lands on it. */
function writeEventParam(id: string | null): void {
	const loc = globalThis.location;
	if (loc) history.replaceState(history.state, "", withEventParam(loc.pathname, loc.search, id));
}

/**
 * Whether the right panel is showing: docked from 1280px, its drawer below. Read reactively by a
 * region that draws differently while it is open; {@link selectEvent} peeks.
 */
export function rightPanelOpen(inflow: boolean = contextPanelInflow()): boolean {
	return inflow ? contextPanelDocked.value : contextDrawerOpen.value;
}

/** Show the pick in the docked panel, or below 1280px its drawer, remembering the tab it covers. */
function revealPanel(): void {
	const showing = panelTab.peek();
	if (showing !== "event") panelReturn.value = showing;
	panelTab.value = "event";
	if (contextPanelInflow()) contextPanelDocked.value = true;
	else contextDrawerOpen.value = true;
}

/**
 * The inspector's Back: return to the tab the pick covered and let the entry or routine go, so the
 * list stops marking it and the address stops naming it.
 */
export function leaveInspector(): void {
	panelTab.value = panelReturn.peek();
	if (selectedEventId.peek()) deselectEvent();
	if (selectedRoutineId.peek()) deselectRoutine();
}

/**
 * Show an entry in the inspector: docked in the right panel from 1280px, and below that in the panel's
 * drawer. A drawer leaves the grid in view, where the event modal it replaces covered all of it.
 */
export function inspectInPanel(event: CalendarEvent): void {
	selectedEventId.value = event.id;
	selectedRoutineId.value = null;
	writeEventParam(event.id);
	revealPanel();
}

/**
 * Pick an entry, from either view, and show it in the OTHER one.
 *
 * A pick in the list moves the grid onto the entry and flashes it there; a pick on the grid scrolls
 * the list to its row and flashes that. Neither view's scroll is otherwise driven by the other. The
 * details then open where the reader is looking (Decision #441): in the inspector while the right panel
 * is open, and with it closed — or with `popover` on — in the compact popover over the pick, so a click
 * never opens the panel by itself. A pick with no anchor has no popover to point from, so it docks.
 */
export function selectEvent(
	event: CalendarEvent,
	from: "grid" | "list",
	anchor?: EventPopoverAnchor | null,
): void {
	selectedEventId.value = event.id;
	selectedRoutineId.value = null;
	writeEventParam(event.id);
	if (from === "list") {
		calendarFocus.value = event.start;
		pulse(gridSpotlight, event.id);
	} else {
		pulse(laneSpotlight, event.id);
	}
	const popover = calendarInspectMode.peek() === "popover" || !untracked(() => rightPanelOpen());
	if (anchor && popover) {
		// The grid's own copy, so a pick from the list reads as the card it points at (its faces and
		// meeting mark, Decision #700), not as the bare entry.
		inspectPopover.value = { kind: "event", event: gridEvents([event])[0], anchor };
	} else {
		inspectPopover.value = null;
		inspectInPanel(event);
	}
}

/** Let go of the picked entry, and take it off the address. */
export function deselectEvent(): void {
	selectedEventId.value = null;
	writeEventParam(null);
}

/**
 * Open an entry in the event modal (`.evm__panel`), for what the inspector has no room for. `focus`
 * puts the caret where the press was aimed: the Agenda's edit, or the Meeting's (Decision #700).
 */
export function openEventModal(id: string, tab?: EventTab, focus?: EventFocus): void {
	contextDrawerOpen.value = false;
	eventStack.open("event", id, { mode: "view", tab, focus });
}

/**
 * A delete raised outside the body island — the right panel's Delete. The body owns the session's
 * entries and answers it: the same band↔body handshake as {@link createRequest}.
 */
export const removeRequest = signal<string | null>(null);

/** Ask the body to take an entry off the calendar. */
export function requestRemove(id: string): void {
	removeRequest.value = id;
}

/** An in-place edit from the right panel, for the body to write: the same handshake. */
export const updateRequest = signal<CalendarEvent | null>(null);

/** Ask the body to save an entry the inspector changed. */
export function requestUpdate(next: CalendarEvent): void {
	updateRequest.value = next;
}

/** The reader's own alerts changing on an entry in the right panel: the same handshake. */
export const remindersRequest = signal<
	{ event: CalendarEvent; reminders: EntryReminder[] | null } | null
>(null);

/** Ask the body to save the reader's alerts for an entry. `null` follows their default. */
export function requestReminders(event: CalendarEvent, reminders: EntryReminder[] | null): void {
	remindersRequest.value = { event, reminders };
}

/** An entry a write in the right panel re-read, for the body to adopt: the same handshake. */
export const eventReread = signal<CalendarEvent | null>(null);

/** Hand the body an entry the server just answered with. */
export function publishEvent(event: CalendarEvent): void {
	eventReread.value = event;
}

/** One colour picked outside the body, waiting for it: a swatch token, or `null` for the default. */
export interface RecolourAsk {
	event: CalendarEvent;
	accent: string | null;
}

/**
 * Colours picked in the lane's menu or the inspector, queued for the body, which applies each at once
 * and saves the last of a quick run (Decision #441). A queue rather than one value, so two picks in
 * one tick both land.
 */
export const recolourRequest = signal<readonly RecolourAsk[]>([]);

/** Ask the body to draw an entry in another colour. */
export function requestRecolour(event: CalendarEvent, accent: string | null): void {
	recolourRequest.value = [...recolourRequest.peek(), { event, accent }];
}

/** An entry a menu's Duplicate is starting a new one from. The body owns the composer it opens in. */
export const duplicateAsk = signal<CalendarEvent | null>(null);

/** Ask the body to open the composer on a copy of an entry; nothing is saved until the reader saves. */
export function requestDuplicate(event: CalendarEvent): void {
	duplicateAsk.value = event;
}

/** An entry a menu's Delete is asking the reader to confirm. The body owns the one confirmation. */
export const deleteAsk = signal<CalendarEvent | null>(null);

/** Ask the reader, through the body's confirmation, whether to delete an entry. */
export function requestDeleteConfirm(event: CalendarEvent): void {
	deleteAsk.value = event;
}
// #endregion

// #region Routines
/**
 * The reader's live routines. Published by the body and written by whichever region changed one: unlike
 * an entry, nothing else derives from the list, so it needs no handshake. `null` until the body has
 * mounted, when a region reads the SSR page instead ({@link routinesOn}), because this module is shared
 * by every request during SSR.
 */
export const calendarRoutines = signal<readonly Routine[] | null>(null);

/** The routines a region should draw: the live list once there is one, else the page's. */
export function routinesOn(page: SchedulePage | null | undefined): readonly Routine[] {
	return calendarRoutines.value ?? page?.routines ?? [];
}

/** The routine in the inspector. It holds one thing at a time, so this and an entry never coexist. */
export const selectedRoutineId = signal<string | null>(null);

/** The routines the reader has unfolded in the lane. View state, so it stays out of the address. */
export const openRoutines = signal<readonly string[]>([]);

/**
 * Whether the lane's two sections are unfolded (Decision #442). View state like {@link openRoutines}:
 * not stored, so the server's first frame (both open) is the frame the reader gets.
 */
export const routinesSectionOpen = signal(true);
export const eventsSectionOpen = signal(true);

/** Unfold or fold one routine in the lane. */
export function toggleRoutine(id: string): void {
	openRoutines.value = toggle(openRoutines.value, id);
}

/** Keep `?routine=` on the routine in the inspector, as `?event=` is kept on an entry. */
function writeRoutineParam(slug: string | null): void {
	const loc = globalThis.location;
	if (!loc) return;
	history.replaceState(history.state, "", withRoutineParam(loc.pathname, loc.search, slug));
}

/** Show a routine in the inspector, and say so in the address. */
export function inspectRoutine(routine: Routine): void {
	selectedEventId.value = null;
	selectedRoutineId.value = routine.id;
	writeRoutineParam(routine.slug);
	revealPanel();
}

/** Let go of the routine in the inspector, and take it off the address. */
export function deselectRoutine(): void {
	selectedRoutineId.value = null;
	writeRoutineParam(null);
}

/** One entry being organised from outside the body. */
export interface OrganiseAsk {
	event: CalendarEvent;
	change: EntryOrganisation;
}

/**
 * Entries being organised from outside the body: the same handshake as {@link requestUpdate}, queued,
 * because gathering several entries into a routine asks for them all in one tick.
 */
export const organiseRequest = signal<readonly OrganiseAsk[]>([]);

/** Ask the body to move an entry and its series into or out of a routine, or set its behaviour. */
export function requestOrganise(event: CalendarEvent, change: EntryOrganisation): void {
	organiseRequest.value = [...organiseRequest.peek(), { event, change }];
}

/** The Add entries to a routine dialog (Decision #441), mounted by the lane, which raises it. */
export const routineEntriesOpen = signal(false);

/** The routine the dialog opens on, or `null` for the reader to choose. */
export const routineEntriesFor = signal<string | null>(null);

/** Open the dialog that gathers existing entries into a routine. */
export function requestRoutineEntries(routineId: string | null): void {
	routineEntriesFor.value = routineId;
	routineEntriesOpen.value = true;
}

/** Bumped when a write moved entries the body cannot see, so it reads the agenda again. */
export const agendaReload = signal(0);

/** The New routine dialog, mounted once by the body so the lane and the event modal share it. */
export const routineDialogOpen = signal(false);

let afterRoutine: ((routine: Routine) => void) | undefined;

/** Ask for a new routine. `then` hands it back to whoever asked, as the modal's Routine field does. */
export function requestNewRoutine(then?: (routine: Routine) => void): void {
	afterRoutine = then;
	routineDialogOpen.value = true;
}

/** Publish a routine the dialog made, hand it back, and close. */
export function finishNewRoutine(routine: Routine): void {
	calendarRoutines.value = [...(calendarRoutines.peek() ?? []), routine];
	afterRoutine?.(routine);
	afterRoutine = undefined;
	routineDialogOpen.value = false;
}
// #endregion

// #region Overlays the bands open
/** The id of the middle-nav panel's month navigator — the header band's toggle controls it. */
export const CALENDAR_PANEL_ID = "cal-panel";

/**
 * The export modal. Opened by the footer rig's Export and mounted once, by the rig. Import needs no
 * counterpart: its popover is anchored to the trigger that opened it, so the trigger owns it.
 */
export const exportOpen = signal(false);

/**
 * A create request raised by a BAND.
 *
 * The event modal is mounted by the body island — it is the only region that holds the page's
 * timezone, the viewer's access and the modal stack — so New event in the footer rig (and its
 * counterpart on the lane's collapsed rail) cannot open it directly. It raises this instead and the
 * body answers, which is the same footer↔body handshake the board's Create Ticket uses.
 */
export const createRequest = signal(0);

/** What the next blank entry is: an Event, or a Reminder (the lane's New reminder). */
export const createClass = signal<EntryClass>("event");

/** What the next blank entry starts with beyond its time: the routine a lane row's add made it in. */
export const createSeed = signal<EntrySeed | null>(null);

/** Ask the body to open a blank Event. */
export function requestCreate(): void {
	requestCreateEntry("event");
}

/** Ask the body to open a blank Event or Reminder, starting from `seed` where one is given. */
export function requestCreateEntry(entry: EntryClass, seed?: EntrySeed): void {
	createClass.value = entry;
	createSeed.value = seed ?? null;
	createRequest.value++;
}

/**
 * Ask the body to open a blank Event already in `routine`, on its behaviour and cadence
 * ({@link routineSeed}): the routine row's add in the lane.
 */
export function requestCreateInRoutine(routine: Routine): void {
	requestCreateEntry("event", routineSeed(routine));
}
// #endregion

// #region Imports
/**
 * A calendar file read by the header band's Import popover, handed to the body to lay down.
 *
 * An import becomes the host's OWN entries (Decision #442, REVERSING #440's view-only import): the
 * body owns the composer and its one write path, so the popover — another hydration root — reads and
 * previews the file and then raises this, and the body plans it (`import-plan.ts`), opens the review
 * modal past `IMPORT_REVIEW_THRESHOLD` entries, and writes it through the event door. A file
 * dropped on the grid takes the same path from the body itself.
 */
export const importRequest = signal<CalendarImportPreview | null>(null);

/** Hand a read file to the body to import. */
export function requestImport(preview: CalendarImportPreview): void {
	importRequest.value = preview;
}
// #endregion
