import type { CalendarEvent } from "@projective/types/scheduling";
import type { CalendarViewMode } from "@ui/calendar/core/types.ts";
import type { MenuItem } from "@ui/types/mod.ts";
import { composeMenu } from "@ui/navigation/core/link-actions.ts";
import { menuActions } from "@ui/navigation/core/menu-actions.ts";
import { canvasActions, canvasMenu } from "@ui/navigation/core/canvas-actions.ts";

/**
 * event-menu — the ONE menu a calendar entry has, wherever it is drawn: the `/calendar` grid and lane
 * (`agendaRows`) and a team's or business's calendar (`EntityEntryMenu`). Its rows, their words and
 * their order live here; each surface says which of them this entry can honour, and one it cannot is
 * left out. The rows of a calendar's empty space are here too ({@link calendarAreaMenu}).
 *
 * Pure: no DOM, no signals.
 */

// #region The entry
/** What an entry's menu does. A verb left out is a row left out. */
export interface EventMenuActions {
	/** View details: the entry in the inspector, read as anyone on it reads it. */
	open: (event: CalendarEvent) => void;
	edit?: (event: CalendarEvent) => void;
	/** Start a new entry from this one, in the composer, saved only when the reader saves it. */
	duplicate?: (event: CalendarEvent) => void;
	/** Where the entry's project opens, for an entry that has one. */
	projectHref?: string | null;
	/** The surface's own rows between the verbs and the links: a colour, a routine. */
	organise?: readonly MenuItem[];
	/** The address that opens this entry on this calendar. */
	href: string;
	copied?: (ok: boolean) => void;
	copyDetails?: (event: CalendarEvent) => void;
	remove?: (event: CalendarEvent) => void;
}

/**
 * The rows for one entry: View details · Edit · Duplicate · Open project | the surface's own | Copy
 * link · Copy details | Delete.
 */
export function eventMenu(event: CalendarEvent, act: EventMenuActions): MenuItem[] {
	const { edit, duplicate, copyDetails, remove } = act;
	return composeMenu(
		[
			{ key: "open", label: "View details", icon: "eye", command: () => act.open(event) },
			...(edit ? [menuActions.edit({ onSelect: () => edit(event) })] : []),
			...(duplicate ? [menuActions.duplicate({ onSelect: () => duplicate(event) })] : []),
			...(act.projectHref
				? [{ key: "project", label: "Open project", icon: "external-link", url: act.projectHref }]
				: []),
		],
		act.organise ?? [],
		[
			menuActions.copyLink({ href: act.href, onCopied: act.copied }),
			...(copyDetails
				? [{
					key: "copy-details",
					label: "Copy details",
					icon: "copy",
					command: () => copyDetails(event),
				}]
				: []),
		],
		remove ? [menuActions.delete({ onSelect: () => remove(event) })] : [],
	);
}
// #endregion

// #region The empty space
/** The views a calendar's empty-area menu switches between, in the order the ruler runs. */
export const MENU_VIEWS: readonly { value: CalendarViewMode; label: string }[] = [
	{ value: "day", label: "Day" },
	{ value: "week", label: "Week" },
	{ value: "month", label: "Month" },
	{ value: "timeline", label: "Timeline" },
];

/** What a calendar's empty-area menu reads and does. */
export interface CalendarAreaInput {
	/** New event, on the slot under the pointer where there was one. Empty where nothing is authored. */
	create: readonly MenuItem[];
	/** The calendars on the page with their layer switches; offered only where there is a choice. */
	calendars?: {
		options: readonly { value: string; label: string }[];
		shown: readonly string[];
		onToggle: (slug: string) => void;
	};
	view: CalendarViewMode;
	onView: (view: CalendarViewMode) => void;
	/** The address of the availability page, where this calendar has one. */
	availabilityHref?: string;
	/** The middle lane's own row, empty where there is no lane. */
	lane: readonly MenuItem[];
}

/** New event | Calendars | View · Availability · the lane's toggle. */
export function calendarAreaMenu(input: CalendarAreaInput): MenuItem[] {
	const { calendars } = input;
	return canvasMenu({
		create: input.create,
		filter: calendars && calendars.options.length > 1
			? canvasActions.filter({
				label: "Calendars",
				options: calendars.options,
				active: calendars.shown,
				onToggle: calendars.onToggle,
			})
			: undefined,
		view: [
			canvasActions.choice({
				label: "View",
				icon: "calendar",
				options: MENU_VIEWS,
				value: input.view,
				onSelect: input.onView,
			}),
			...(input.availabilityHref
				? [{
					key: "availability",
					label: "Availability view",
					icon: "clock",
					url: input.availabilityHref,
				}]
				: []),
			...input.lane,
		],
	});
}
// #endregion
