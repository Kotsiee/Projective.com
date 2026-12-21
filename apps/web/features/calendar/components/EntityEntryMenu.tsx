import type { JSX, RefObject } from "preact";
import type { CalendarContextTarget, CalendarRange } from "@projective/ui/calendar";
import { Tooltip } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { ActionMenu, type MenuItem } from "@projective/ui/navigation";
import type { CalendarEvent } from "@projective/types/scheduling";
import { laneToggleRows } from "@web/utils/canvas-menu-rows.ts";
import {
	type EntityCalendarScope,
	entityEntryEditable,
	entryLinkOf,
	projectHrefOf,
} from "../core/entity-agenda.ts";
import { calendarAreaMenu, eventMenu } from "../core/event-menu.ts";
import {
	calendarPage,
	calendarView,
	openEventModal,
	requestDeleteConfirm,
	requestDuplicate,
	selectEvent,
	showCalendarView,
} from "../core/calendar-state.ts";
import { useEntryClipboard } from "../hooks/useEntryClipboard.ts";

/** Props for {@link EntityEntryMenu}. */
export interface EntityEntryMenuProps {
	scope: EntityCalendarScope;
	/** Whether the authoring rows are drawn (`effectiveAuthoring`). */
	canAuthor: boolean;
	/** The view the menu belongs to, so View details is a pick from there. */
	from: "grid" | "list";
	/**
	 * A ROW's menu: its entry, opened by the trailing kebab and by a right-click on `surface` (the row).
	 * Leave out for the GRID's, which reads what the grid said was under the pointer from `target`.
	 */
	event?: CalendarEvent;
	/** The region whose right-click opens the menu. */
	surface: RefObject<HTMLElement | null>;
	/** The grid's: what the right-click landed on. */
	target?: CalendarContextTarget | null;
	/** The grid's: New event on the slot under the pointer, where the viewer may author. */
	onCreateAt?: (range: CalendarRange) => void;
}

/**
 * EntityEntryMenu — the ONE menu an entry has on a team's or business's calendar (Decision #725), on a
 * panel row (its trailing kebab, and a right-click on the row) and on the grid (a right-click): the
 * agenda's own event menu ({@link eventMenu}) with Open project, its Edit · Duplicate · Delete only on
 * the entity's own entries the viewer may change ({@link entityEntryEditable}). On the grid, a
 * right-click on empty time offers the view and the lane's toggle, under New event on that slot for a
 * `manage_calendar` holder. `/calendar`'s own entries keep `EntryActionMenu`, whose colour and routine
 * rows belong to a person's agenda.
 */
export function EntityEntryMenu(props: EntityEntryMenuProps): JSX.Element {
	const clipboard = useEntryClipboard();
	const event = props.event ?? props.target?.event as CalendarEvent | undefined;
	const range = props.target?.range ?? null;

	const model = (): MenuItem[] => {
		if (event) {
			const link = entryLinkOf(props.scope.path, event.id);
			const editable = entityEntryEditable(event, props.canAuthor);
			return eventMenu(event, {
				open: (ev) => selectEvent(ev, props.from),
				edit: editable ? (ev) => openEventModal(ev.id) : undefined,
				duplicate: editable ? requestDuplicate : undefined,
				projectHref: projectHrefOf(event),
				href: link,
				copied: clipboard.linkCopied,
				copyDetails: (ev) =>
					void clipboard.copyDetails(ev, calendarPage.peek()?.timezone ?? "UTC", link),
				remove: editable ? requestDeleteConfirm : undefined,
			});
		}
		return calendarAreaMenu({
			create: props.canAuthor && range && props.onCreateAt
				? [{
					key: "new",
					label: "New event",
					icon: "calendar-plus",
					command: () => props.onCreateAt?.(range),
				}]
				: [],
			view: calendarView.value,
			onView: showCalendarView,
			lane: laneToggleRows(),
		});
	};
	const label = event ? "Event actions" : "Calendar actions";

	// The grid's: a right-click alone opens it.
	if (!props.event) return <ActionMenu model={model} surface={props.surface} aria-label={label} />;
	return (
		<ActionMenu
			model={model}
			surface={props.surface}
			placement="bottom-end"
			aria-label={label}
			trigger={(api) => (
				<Tooltip content="More" density="compact">
					<Button
						class="cal-up__more ui-hit"
						triggerRef={api.ref}
						variant="text"
						severity="secondary"
						size="sm"
						iconOnly
						rounded
						icon={<Icon name="kebab" size="xs" />}
						aria-label={`More for ${event?.title ?? "this entry"}`}
						aria-haspopup="menu"
						aria-expanded={api.expanded}
						aria-controls={api.panelId}
						onClick={api.toggle}
					/>
				</Tooltip>
			)}
		/>
	);
}
