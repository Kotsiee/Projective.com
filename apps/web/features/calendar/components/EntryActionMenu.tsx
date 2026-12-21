import type { JSX, RefObject } from "preact";
import { ActionMenu, type MenuItem } from "@projective/ui/navigation";
import { laneToggleRows } from "@web/utils/canvas-menu-rows.ts";
import type { CalendarContextTarget, CalendarRange } from "@projective/ui/calendar";
import { type CalendarEvent, integrationLabel } from "@projective/types/scheduling";
import { calendarModeHref } from "../core/availability-view.ts";
import { type CalendarAreaInput, calendarAreaMenu } from "../core/event-menu.ts";
import { entryLinkOf } from "../core/entity-agenda.ts";
import { useEntryClipboard } from "../hooks/useEntryClipboard.ts";
import { agendaRows, authoringFor, type EntryMenuExtras } from "../core/calendar-authoring.ts";
import {
	calendarPage,
	calendarView,
	openEventModal,
	requestDeleteConfirm,
	requestDuplicate,
	requestNewRoutine,
	requestOrganise,
	requestRecolour,
	routinesOn,
	selectEvent,
	showCalendarView,
	sourceIsVisible,
	sourcesOnPage,
	toggleSource,
} from "../core/calendar-state.ts";
import { entryOrganisable } from "../core/routine-actions.ts";
import { joinRoutine, leaveRoutine } from "../core/routine-view.ts";
import { eventColourRow } from "./EventColorGrid.tsx";

/** What `/calendar` authors: its host's own entries, through the event door (C7 (a)). */
const AUTHORING = authoringFor("personal");

/** The agenda's own address, the base of a copied entry link. */
const AGENDA = calendarModeHref("agenda");

/** Props for {@link EntryActionMenu}. */
export interface EntryActionMenuProps {
	/** The region whose right-click opens the menu. */
	surface: RefObject<HTMLElement | null>;
	/** What the right-click landed on: an entry, a slot, or nothing the region could name. */
	target: CalendarContextTarget | null;
	tz: string;
	/** The view the menu belongs to, so its View details is a pick from there. */
	from: "grid" | "list";
	/** New event on the slot under the pointer. */
	onCreateAt?: (range: CalendarRange) => void;
	/** New event at the focus, where the region could place none. */
	onCreateBlank?: () => void;
	/** The rows for a press on no entry, in place of New event (the lane's own). */
	background?: MenuItem[];
}

/** What the calendar's empty space offers beyond New event, read from the shared view state. */
function area(): Omit<CalendarAreaInput, "create"> {
	const slugs = sourcesOnPage(calendarPage.value?.events ?? []);
	return {
		calendars: {
			options: slugs.map((slug) => ({ value: slug, label: integrationLabel(slug) })),
			shown: slugs.filter(sourceIsVisible),
			onToggle: toggleSource,
		},
		view: calendarView.value,
		onView: showCalendarView,
		availabilityHref: calendarModeHref("availability"),
		lane: laneToggleRows(),
	};
}

/** The rows an entry's menu adds beyond the shared verbs, answered through the body's handshakes. */
function extras(): EntryMenuExtras {
	return {
		colour: (ev) => eventColourRow(ev, (accent) => requestRecolour(ev, accent)),
		routines: routinesOn(calendarPage.value),
		organisable: entryOrganisable,
		organise: (ev, routine) =>
			requestOrganise(ev, routine ? joinRoutine(ev, routine) : leaveRoutine(ev)),
		newRoutine: (ev: CalendarEvent) =>
			requestNewRoutine((routine) => requestOrganise(ev, joinRoutine(ev, routine))),
	};
}

/**
 * EntryActionMenu — the ONE right-click menu an agenda entry has (Decisions #380, #441), on the grid
 * and in the lane alike: View details · Edit · Duplicate, its colour and Routine, Copy link · Copy
 * details, and Delete, with the changing rows only on an entry the reader hosts. Anywhere else it is the
 * calendar's own menu: New event (or the lane's rows), which calendars show, the view, Availability and
 * the lane's toggle. Every row answers through `calendar-state`, so the lane, a separate hydration
 * root, reaches the same writes and the same delete confirmation as the grid.
 */
export function EntryActionMenu(props: EntryActionMenuProps): JSX.Element {
	const { target, tz, from, background } = props;
	const clipboard = useEntryClipboard();
	const link = (ev: CalendarEvent) => entryLinkOf(AGENDA, ev.id);
	const model = () =>
		target?.event || !background
			? agendaRows(
				target,
				tz,
				{
					create: (range) => props.onCreateAt?.(range),
					createBlank: () => props.onCreateBlank?.(),
					open: (ev) => selectEvent(ev, from),
					edit: (ev) => openEventModal(ev.id),
					duplicate: requestDuplicate,
					href: link,
					copied: clipboard.linkCopied,
					copyDetails: (ev) => void clipboard.copyDetails(ev, tz, link(ev)),
					remove: requestDeleteConfirm,
				},
				AUTHORING,
				extras(),
				area(),
			)
			: calendarAreaMenu({ ...area(), create: background });
	return (
		<ActionMenu
			model={model}
			surface={props.surface}
			aria-label={target?.event ? "Event actions" : "Calendar actions"}
		/>
	);
}
