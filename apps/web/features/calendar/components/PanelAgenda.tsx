import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { calendarTime } from "@projective/ui/calendar";
import { AvatarStack, Tag } from "@projective/ui/display";
import { Icon } from "@projective/ui/icons";
import { LaneEmpty, LaneList, LaneSection } from "@projective/ui/navigation";
import type { CalendarEvent, SchedulePage } from "@projective/types/scheduling";
import { AgendaFilters } from "./AgendaFilters.tsx";
import { AgendaRow } from "./AgendaRow.tsx";
import { EntityEntryMenu } from "./EntityEntryMenu.tsx";
import {
	laneSpotlight,
	leavingEvents,
	pendingInvitations,
	selectedEventId,
	visibleEvents,
} from "../core/calendar-state.ts";
import {
	ENTITY_KIND_LABEL,
	type EntityCalendarScope,
	entityKindOf,
	entriesOnDay,
	entryStatusOf,
	groupByProject,
} from "../core/entity-agenda.ts";
import { repeatSentence } from "../core/event-recurrence.ts";
import { listRows } from "../core/event-series.ts";

/** Props for {@link PanelAgenda}. */
export interface PanelAgendaProps {
	page: SchedulePage | null;
	/** Whether Invitations Only is on, settled from the address for the first byte. */
	invitationsOn: boolean;
	/** The page the Invitations row narrows. */
	path: string;
	/** The entity, its projects, and whether the viewer may author its own entries (Decision #725). */
	scope?: EntityCalendarScope;
	/** Whether the authoring rows are drawn: the scope's, or the Dev Context Switcher's in its place. */
	canAuthor?: boolean;
}

/** What one row of the Events tab needs beyond the entry. */
interface RowContext {
	all: readonly CalendarEvent[];
	tz: string;
	now: number;
	selected: string | null;
	flashing: string | null;
	leaving: readonly string[];
	scope: EntityCalendarScope;
	canAuthor: boolean;
}

/**
 * One row of an entity's Events tab: the lane's {@link AgendaRow}, then what its section reads — a
 * dated item's one lifecycle status, a session's attendees — and the entry's menu, opened from its
 * trailing kebab or a right-click anywhere on the row ({@link EntityEntryMenu}).
 */
function EntityAgendaRow(props: { event: CalendarEvent; ctx: RowContext }): JSX.Element {
	const { event, ctx } = props;
	const rowRef = useRef<HTMLDivElement>(null);
	const dates = entityKindOf(event) === "dates";
	const status = dates ? entryStatusOf(event, ctx.now) : null;
	const faces = dates || event.masked
		? []
		: (event.roster ?? []).filter((a) => !a.isGuest).map((a) => ({
			name: a.name,
			avatar: a.avatar,
		}));
	return (
		<AgendaRow
			event={event}
			repeat={repeatSentence(event, ctx.all, ctx.tz)}
			tz={ctx.tz}
			selected={event.id === ctx.selected}
			flashing={event.id === ctx.flashing}
			all={ctx.all}
			leaving={ctx.leaving.includes(event.id)}
			rowRef={rowRef}
			trailing={
				<span class="cal-up__trail">
					{status
						? <Tag value={status.label} severity={status.severity} variant="subtle" rounded />
						: null}
					{faces.length > 0
						? <AvatarStack people={faces} max={3} size="sm" class="cal-up__faces" />
						: null}
					<EntityEntryMenu
						scope={ctx.scope}
						canAuthor={ctx.canAuthor}
						from="list"
						event={event}
						surface={rowRef}
					/>
				</span>
			}
		/>
	);
}

/**
 * The entity's two folding sections (Decision #725): Milestones & deadlines, headed project by project
 * (the entity's own first), and Sessions & meetings, in time order. A section with nothing in it is
 * not drawn.
 */
function EntitySections(
	props: { listed: readonly CalendarEvent[]; ctx: RowContext },
): JSX.Element {
	const datesOpen = useSignal(true);
	const sessionsOpen = useSignal(true);
	const dates = props.listed.filter((e) => entityKindOf(e) === "dates");
	const sessions = props.listed.filter((e) => entityKindOf(e) === "sessions");
	return (
		<>
			{dates.length > 0
				? (
					<LaneSection
						id="entity-dates"
						icon={<Icon name="flag" />}
						label={ENTITY_KIND_LABEL.dates}
						open={datesOpen.value}
						onToggle={() => (datesOpen.value = !datesOpen.value)}
					>
						{groupByProject(dates, props.ctx.scope).map((group) => (
							<div class="cal-panel__group" key={group.key} role="group" aria-label={group.label}>
								<span class="cal-panel__group-head">{group.label}</span>
								<LaneList label={group.label}>
									{group.rows.map((e) => <EntityAgendaRow key={e.id} event={e} ctx={props.ctx} />)}
								</LaneList>
							</div>
						))}
					</LaneSection>
				)
				: null}
			{sessions.length > 0
				? (
					<LaneSection
						id="entity-sessions"
						icon={<Icon name="calendar" />}
						label={ENTITY_KIND_LABEL.sessions}
						open={sessionsOpen.value}
						onToggle={() => (sessionsOpen.value = !sessionsOpen.value)}
					>
						<LaneList label={ENTITY_KIND_LABEL.sessions}>
							{sessions.map((e) => <EntityAgendaRow key={e.id} event={e} ctx={props.ctx} />)}
						</LaneList>
					</LaneSection>
				)
				: null}
		</>
	);
}

/** Props for {@link PanelDay}. */
export interface PanelDayProps {
	page: SchedulePage | null;
	/** The day the grid is on: the one the month navigator has picked. */
	focus: number;
	/** Whether Invitations Only is on, so the day narrows as the grid beside it does. */
	invitationsOn: boolean;
	/** On a team's or business's calendar: the rows carry the entry's status, faces and menu. */
	scope?: EntityCalendarScope;
	canAuthor?: boolean;
}

/**
 * PanelDay — the Month tab's summary of the day the navigator has picked, below one hairline: what is
 * on it, in start order, as the list's own rows, so a pick from here opens the entry in this panel
 * exactly as one from the Events tab does. Its filters are the grid's, so the two never disagree.
 */
export function PanelDay(props: PanelDayProps): JSX.Element {
	const page = props.page;
	const tz = page?.timezone ?? "UTC";
	const all: readonly CalendarEvent[] = page?.events ?? [];
	const now = page?.now ?? Date.now();
	const dayStart = calendarTime.startOfDay(props.focus, tz);
	const dayEnd = calendarTime.addZonedDays(dayStart, 1, tz);
	const rows = entriesOnDay(visibleEvents(all, props.invitationsOn), dayStart, dayEnd);
	const label = calendarTime.fmtDayLabel(dayStart, tz);
	const selected = selectedEventId.value;
	const flashing = laneSpotlight.value;
	const leaving = leavingEvents.value;
	const ctx: RowContext | null = props.scope
		? {
			all,
			tz,
			now,
			selected,
			flashing,
			leaving,
			scope: props.scope,
			canAuthor: props.canAuthor ?? props.scope.canAuthor,
		}
		: null;
	return (
		<section class="cal-panel__day" aria-label={`On ${label}`}>
			<p class="cal-panel__day-head">{label}</p>
			{rows.length === 0
				? <p class="cal-panel__day-empty">Nothing on this day.</p>
				: (
					<LaneList label={`On ${label}`}>
						{rows.map((e) =>
							ctx ? <EntityAgendaRow key={e.id} event={e} ctx={ctx} /> : (
								<AgendaRow
									key={e.id}
									event={e}
									repeat={repeatSentence(e, all, tz)}
									tz={tz}
									selected={e.id === selected}
									flashing={e.id === flashing}
									all={all}
									leaving={leaving.includes(e.id)}
								/>
							)
						)}
					</LaneList>
				)}
		</section>
	);
}

/**
 * PanelAgenda — the right panel's Events tab on a team's or business's calendar: what the `/calendar`
 * lane holds — the search, the filter, Invitations and every entry they leave — for a console whose
 * lane is its management rail. An entity's entries fold into two sections, Milestones & deadlines
 * (headed by project, each with its one status) and Sessions & meetings (with who is in them), and
 * every row carries its menu (Decision #725). The rows are the lane's own ({@link AgendaRow}): a pick
 * moves the grid onto the entry and opens it in this panel, whose Back returns here. The list scrolls
 * on its own and opens on what is next.
 */
export function PanelAgenda(props: PanelAgendaProps): JSX.Element {
	const listRef = useRef<HTMLDivElement>(null);
	const page = props.page;
	const tz = page?.timezone ?? "UTC";
	const all: readonly CalendarEvent[] = page?.events ?? [];
	const now = page?.now ?? Date.now();
	const selected = selectedEventId.value;
	const flashing = laneSpotlight.value;
	const leaving = leavingEvents.value;
	const listed = listRows(visibleEvents(all, props.invitationsOn), now, selected);

	useEffect(() => {
		const list = listRef.current;
		const next = listed.find((e) => e.end > now);
		const row = next
			? list?.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(next.id)}"]`)
			: null;
		if (!list || !row) return;
		list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
	}, []);

	const empty = (
		<LaneEmpty
			title={props.invitationsOn ? "No invitations" : "No events"}
			note={props.invitationsOn
				? "Anything you are invited to waits here for your answer."
				: "Nothing matches the search and filters you have set."}
		/>
	);

	return (
		<div class="cal-panel__agenda">
			<div class="cal-panel__agenda-head">
				<AgendaFilters
					events={all}
					tz={tz}
					invitationsOn={props.invitationsOn}
					invitations={pendingInvitations(all, now).length}
					path={props.path}
					searchLabel="Search this calendar"
					scope={props.scope}
				/>
			</div>
			<div class="cal-panel__list" ref={listRef}>
				{props.scope
					? listed.length === 0 ? <LaneList label="Events">{empty}</LaneList> : (
						<EntitySections
							listed={listed}
							ctx={{
								all,
								tz,
								now,
								selected,
								flashing,
								leaving,
								scope: props.scope,
								canAuthor: props.canAuthor ?? props.scope.canAuthor,
							}}
						/>
					)
					: (
						<LaneList label="Events">
							{listed.length === 0 ? empty : listed.map((e) => (
								<AgendaRow
									key={e.id}
									event={e}
									repeat={repeatSentence(e, all, tz)}
									tz={tz}
									selected={e.id === selected}
									flashing={e.id === flashing}
									all={all}
									leaving={leaving.includes(e.id)}
								/>
							))}
						</LaneList>
					)}
			</div>
		</div>
	);
}
