import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import {
	LaneBar,
	LaneFilterPopover,
	type LaneToggleOption,
	LaneToggleRow,
	NavItem,
} from "@projective/ui/navigation";
import { LaneSearchField } from "@features/shortcuts/components/LaneSearchField.tsx";
import { Icon, type IconName } from "@projective/ui/icons";
import {
	type CalendarEvent,
	ENTRY_CLASS_PLURAL,
	type EntryClass,
} from "@projective/types/scheduling";
import { CalendarFilterFacets } from "./CalendarFilterFacets.tsx";
import type { EntityCalendarScope } from "../core/entity-agenda.ts";
import { withInvitationsFilter } from "../core/event-deep-link.ts";
import {
	activeFilterCount,
	calendarQuery,
	classesOnPage,
	hiddenClassesAt,
	resetFilters,
	setInvitationsOnly,
	showOnlyClass,
	soleVisibleClass,
} from "../core/calendar-state.ts";
import type { CalendarAddress } from "../core/calendar-address.ts";

/** The registry glyph each class is drawn with, in the quick row and on the closed lane. */
export const CLASS_ICON: Record<EntryClass, IconName> = { event: "calendar", reminder: "flag" };

/** What every part of the agenda's narrowing reads. */
interface AgendaNarrowingProps {
	/** Every entry on the page, the session's own included. */
	events: readonly CalendarEvent[];
	/** What the URL asks to be shown (Decision #413), so `?kind=` presses its row in the first byte. */
	address?: CalendarAddress;
}

/** The agenda's search field, shared by the lane and the grid beside it. */
export function AgendaSearch({ label = "Search your calendar" }: { label?: string }): JSX.Element {
	return (
		<LaneSearchField
			value={calendarQuery.value}
			placeholder={label}
			label={label}
			icon={<Icon name="search" />}
			onInput={(v) => (calendarQuery.value = v)}
		/>
	);
}

/** Props for {@link AgendaFilterMenu}. */
export interface AgendaFilterMenuProps extends AgendaNarrowingProps {
	tz: string;
	/** A team's or business's calendar (Decision #725), whose filter reads its Type and Project facets. */
	scope?: EntityCalendarScope;
}

/** The shared {@link LaneFilterPopover} over {@link CalendarFilterFacets}. */
export function AgendaFilterMenu(props: AgendaFilterMenuProps): JSX.Element {
	const open = useSignal(false);
	return (
		<LaneFilterPopover
			open={open}
			active={activeFilterCount(props.address)}
			icon={<Icon name="filter" />}
			onReset={resetFilters}
		>
			<CalendarFilterFacets events={props.events} tz={props.tz} scope={props.scope} />
		</LaneFilterPopover>
	);
}

/**
 * The Event type quick row. It offers only the classes actually ON the page, so it never presents a
 * filter that would empty the list, and draws nothing when there is one. It is SINGLE-select, because
 * the shared lane chrome names every toggle "Show {label} only" and a control has to mean what its
 * accessible name says. It writes the same `hiddenClasses` deny list the filter's facet reads, so the
 * two are one axis with two entry points, and the filter's count already holds it.
 */
export function AgendaClassRow({ events, address }: AgendaNarrowingProps): JSX.Element | null {
	const present = classesOnPage(events);
	if (present.length < 2) return null;
	const options: readonly LaneToggleOption<EntryClass>[] = present.map((entry) => ({
		key: entry,
		label: ENTRY_CLASS_PLURAL[entry],
		icon: <Icon name={CLASS_ICON[entry]} />,
	}));
	const solo = soleVisibleClass(present, hiddenClassesAt(address));
	return (
		<LaneToggleRow
			label="Event type"
			options={options}
			active={solo ? [solo] : []}
			onToggle={(c) => showOnlyClass(c, present)}
		/>
	);
}

/** Props for {@link AgendaFilters}. */
export interface AgendaFiltersProps extends AgendaFilterMenuProps {
	/** Whether Invitations Only is on. */
	invitationsOn: boolean;
	/** How many invitations are waiting on the reader. */
	invitations: number;
	/** The page the Invitations row narrows, for its address. */
	path: string;
	/** The search field's placeholder and name (default "Search your calendar"). */
	searchLabel?: string;
}

/**
 * AgendaFilters — what narrows an agenda list and the grid beside it, stacked for the top of the right
 * panel's Events tab: {@link AgendaSearch} with {@link AgendaFilterMenu}, the {@link AgendaClassRow}
 * (not on a team's or business's calendar, whose list already splits by kind), and Invitations with the
 * count waiting on the reader (`?filter=invitations`), drawn only while there is something to narrow to
 * or the narrowing is on and has to be turned off. The `/calendar` lane lays the same parts out in its
 * own header and footer.
 */
export function AgendaFilters(props: AgendaFiltersProps): JSX.Element {
	const { invitationsOn, invitations } = props;
	return (
		<>
			<LaneBar>
				<AgendaSearch label={props.searchLabel} />
				<AgendaFilterMenu
					events={props.events}
					tz={props.tz}
					address={props.address}
					scope={props.scope}
				/>
			</LaneBar>

			{props.scope ? null : <AgendaClassRow events={props.events} address={props.address} />}

			{invitations > 0 || invitationsOn
				? (
					<NavItem
						href={withInvitationsFilter(props.path, "", !invitationsOn)}
						label="Invitations"
						aria-label={`Invitations, ${invitations} waiting for your answer`}
						icon={<Icon name="mail" />}
						active={invitationsOn}
						trailing={<span class="cal-lane__count">{invitations}</span>}
						onClick={(e) => {
							if (e.metaKey || e.ctrlKey || e.shiftKey) return;
							e.preventDefault();
							setInvitationsOnly(!invitationsOn);
						}}
					/>
				)
				: null}
		</>
	);
}
