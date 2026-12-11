import type { JSX, RefObject } from "preact";
import { signal } from "@preact/signals";
import type { CalendarContextTarget, CalendarRange } from "@projective/ui/calendar";
import { Tooltip, useToast } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { ActionMenu, copyLink } from "@projective/ui/navigation";
import type { MenuItem } from "@projective/ui/types";
import type { CalendarEvent } from "@projective/types/scheduling";
import {
	entityRowActions,
	type EntityCalendarScope,
	entryLinkOf,
	projectHrefOf,
} from "../core/entity-agenda.ts";
import { openEventModal, requestDeleteConfirm, selectEvent } from "../core/calendar-state.ts";

/**
 * Whether a body has mounted a toast host for the menu's Copy link to speak through: one module signal
 * feeds every host, so the body mounts one only when the shell has none ({@link EntityEntryMenu}).
 */
export const entityToastHost = signal(false);

/** The rows an entry's menu offers, built from {@link entityRowActions}. */
function entryRows(
	event: CalendarEvent,
	scope: EntityCalendarScope,
	canAuthor: boolean,
	from: "grid" | "list",
	say: (ok: boolean) => void,
): MenuItem[] {
	const project = projectHrefOf(event);
	const rows: Record<string, MenuItem> = {
		view: { label: "View details", icon: "eye", command: () => selectEvent(event, from) },
		edit: { label: "Edit", icon: "edit", command: () => openEventModal(event.id) },
		project: {
			label: "Open project",
			icon: "external-link",
			command: () => project && globalThis.location.assign(project),
		},
		copy: {
			label: "Copy link",
			icon: "link",
			command: () => void copyLink(entryLinkOf(scope.path, event.id)).then(say),
		},
		delete: {
			label: "Delete",
			icon: "trash",
			danger: true,
			command: () => requestDeleteConfirm(event),
		},
	};
	return entityRowActions(event, canAuthor).map((key) => rows[key]);
}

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
	surface: RefObject<HTMLElement>;
	/** The grid's: what the right-click landed on. */
	target?: CalendarContextTarget | null;
	/** The grid's: New event on the slot under the pointer, where the viewer may author. */
	onCreateAt?: (range: CalendarRange) => void;
}

/**
 * EntityEntryMenu — the ONE menu an entry has on a team's or business's calendar (Decision #725), on a
 * panel row (its trailing kebab, and a right-click on the row) and on the grid (a right-click): View
 * details · Edit · Open project · Copy link · Delete, each only where the entry can honour it
 * ({@link entityRowActions}). On the grid, a right-click on an empty slot offers New event to a
 * `manage_calendar` holder, and nothing to anyone else. `/calendar`'s own entries keep
 * `EntryActionMenu`, whose colour and routine rows belong to a person's agenda.
 */
export function EntityEntryMenu(props: EntityEntryMenuProps): JSX.Element | null {
	const toast = useToast();
	const say = (ok: boolean) => {
		if (!document.querySelector(".ui-toast")) entityToastHost.value = true;
		toast.show({
			severity: ok ? "success" : "warn",
			summary: ok ? "Link copied" : "Couldn't copy the link",
			life: 3000,
		});
	};
	const event = props.event ?? props.target?.event as CalendarEvent | undefined;
	const range = props.target?.range ?? null;
	const model: MenuItem[] = event
		? entryRows(event, props.scope, props.canAuthor, props.from, say)
		: props.canAuthor && range && props.onCreateAt
		? [{ label: "New event", icon: "plus", command: () => props.onCreateAt?.(range) }]
		: [];
	const label = event ? "Event actions" : "Calendar actions";

	if (!props.event) {
		// The grid's: a right-click alone opens it, and a press on nothing it can act on opens nothing.
		return model.length > 0
			? <ActionMenu model={model} surface={props.surface} aria-label={label} />
			: null;
	}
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
