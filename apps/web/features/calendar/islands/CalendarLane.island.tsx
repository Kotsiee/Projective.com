import type { JSX, RefObject, TargetedMouseEvent } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import "../styles/calendar-chrome.css";
import { calendarTime, scrollBehaviorFor } from "@projective/ui/calendar";
import { LaneEmpty, LaneList, LaneRow, MiddleLane } from "@projective/ui/navigation";
import { DndContext, type DragEndEvent, DragOverlay, useDraggable } from "@projective/ui/dnd";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { styleVars } from "@ui/core/style.ts";
import {
	type CalendarEvent,
	entryClassOf,
	type Routine,
	type SchedulePage,
} from "@projective/types/scheduling";
import { laneCollapse } from "@web/features/shell/core/lane-collapse.tsx";
import {
	AgendaClassRow,
	AgendaFilterMenu,
	AgendaSearch,
	CLASS_ICON,
} from "../components/AgendaFilters.tsx";
import { AgendaRow, type AgendaRowProps, agendaRowTitle } from "../components/AgendaRow.tsx";
import { calendarSettings, calendarTabs } from "../components/CalendarLaneParts.tsx";
import { EntryActionMenu } from "../components/EntryActionMenu.tsx";
import { RoutineEntriesDialog } from "../components/RoutineEntriesDialog.tsx";
import {
	ENTRY_DRAG,
	EventsSection,
	LooseEntries,
	RoutineSection,
	routineTarget,
} from "../components/RoutineSection.tsx";
import {
	activeFilterCount,
	calendarPage,
	calendarQuery,
	eventsSectionOpen,
	hiddenClassesAt,
	invitationsOnly,
	laneSpotlight,
	leavingEvents,
	openRoutines,
	pendingInvitations,
	requestCreate,
	requestCreateEntry,
	requestCreateInRoutine,
	requestNewRoutine,
	requestOrganise,
	requestRoutineEntries,
	resetFilters,
	routinesOn,
	routinesSectionOpen,
	selectedEventId,
	selectEvent,
	setInvitationsOnly,
	visibleEvents,
} from "../core/calendar-state.ts";
import type { CalendarAddress } from "../core/calendar-address.ts";
import { useCalendarAddress } from "../hooks/useCalendarAddress.ts";
import { useLaneEdgeScroll } from "../hooks/useLaneEdgeScroll.ts";
import { repeatSentence } from "../core/event-recurrence.ts";
import { listRows } from "../core/event-series.ts";
import { timesLabel } from "../core/event-view.ts";
import { entryMark } from "../core/grid-marks.ts";
import { entryOrganisable } from "../core/routine-actions.ts";
import { groupByRoutine, joinRoutine, leaveRoutine } from "../core/routine-view.ts";
import { authoringFor, laneRows } from "../core/calendar-authoring.ts";

/** What the lane authors: the agenda's own entries, as the grid beside it does (C7 (a)). */
const AUTHORING = authoringFor("personal");

/** How many of the next entries the closed lane stands for; more would only be a longer strip of glyphs. */
const RAIL_ENTRIES = 12;

/**
 * CalendarLane — the middle-nav lane for `/calendar`: what is coming, and when am I available.
 *
 * Built on the shared `MiddleLane` (Decisions #782, #785), so its four width states, its header order
 * and its footer are every lane's. Its own part is the body: the two sections below, a row that folds
 * to its title when compact, and, closed, the next {@link RAIL_ENTRIES} entries as glyphs in their own
 * colours.
 *
 * The month navigator is not here: it is the middle-nav PANEL's (`CalendarPanel`), opened from the
 * header band, so the lane's height goes to the list it exists for.
 *
 * It fetches NOTHING. The body island owns the read and publishes it to {@link calendarPage}; this
 * lane renders whatever is in there, so the upcoming list and the grid can never be built from two
 * different responses.
 *
 * **When I am available is its own page** (`/calendar?view=availability`, Decision #376), the second
 * tab at the head of the lane, so this list is the agenda's alone and gets the whole height.
 *
 * **One scroller, two sections** (Decision #442). Routines and Events are both folding
 * `LaneSection`s inside the lane's body, its only scroll container, between the pinned header and
 * footer: one scrollbar, and the two scroll together. With nothing to list at all, one centred empty
 * state takes the place of both. The list
 * is every entry the filters leave, in order and with a series listed once ({@link listRows}),
 * rather than a window that followed the grid's focus — a list that re-anchored whenever the grid
 * scrolled was the grid scrolling it by proxy. The two views meet only on a pick: a row moves the
 * grid onto its entry, and an entry picked on the grid unfolds the section holding its row and brings
 * the row to the middle of the scroller ({@link selectEvent}).
 *
 * **A routine lists once** ({@link RoutineSection}, Decision #389). Its entries fold under it rather
 * than scattering through the list, which is the clutter a routine exists to end, and a row drags
 * between the two through `@projective/ui/dnd`, by pointer or by its grip from the keyboard; a drag
 * held near the scroller's edge scrolls it, so a routine above the fold is still in reach. A routine
 * row's "+" opens a new entry already in it, on its behaviour and cadence, through the same handshake
 * as New event ({@link requestCreateInRoutine}).
 *
 * **A right-click is the grid's** (Decision #441): a row opens the same {@link EntryActionMenu} an
 * entry has on the grid, colour and routine included, and anywhere else the lane's own rows — New
 * event · New reminder · New routine · Add entries to a routine ({@link RoutineEntriesDialog}).
 *
 * **Filter sits beside the search**, the `/projects` anatomy, with the Event type row under them, both
 * narrowing the grid and this list together.
 *
 * **The footer** is New event, Invitations and Scheduling settings. Invitations carries the count of
 * what is waiting on the reader and is a toggle: on, it narrows the grid and this list to them
 * (`?filter=invitations`). The footer band carries New event only below 767px, where the shell removes
 * this lane, so it moves rather than doubles (Decisions #60/#63, #378).
 */
export interface CalendarLaneProps {
	/** The SSR page, so the lane paints its first frame with the same data the grid has. */
	initial: SchedulePage | null;
	/** The address asks for invitations alone, so the first byte is already narrowed. */
	invitations?: boolean;
	/** What the agenda's URL asks to be shown (Decision #413), so `?kind=` narrows the first byte. */
	address?: CalendarAddress;
}

export default function CalendarLane(props: CalendarLaneProps): JSX.Element {
	useCalendarAddress(props.address, props.initial?.timezone ?? null);
	const laneRef = useRef<HTMLDivElement>(null);
	/** The lane's one scroller, holding both sections. */
	const scrollRef = useRef<HTMLDivElement>(null);
	/** The row being dragged, for the ghost that follows the pointer. */
	const dragged = useSignal<CalendarEvent | null>(null);
	/** Off until the mount below has moved the address's narrowing into the shared signal. */
	const settled = useSignal(false);
	/** What the last right-click in the lane landed on. */
	const pointed = useSignal<{ event: CalendarEvent | null; routine: Routine | null }>({
		event: null,
		routine: null,
	});

	useEffect(() => {
		if (props.invitations) invitationsOnly.value = true;
		settled.value = true;
	}, []);

	// The body's published page wins the moment it exists; the SSR prop covers the first frame.
	const page = calendarPage.value ?? props.initial;
	const tz = page?.timezone ?? "UTC";
	const all: readonly CalendarEvent[] = page?.events ?? [];
	const selected = selectedEventId.value;
	const routines = routinesOn(page);
	const now = page?.now ?? Date.now();
	const invitesOn = settled.value ? invitationsOnly.value : props.invitations === true;
	const invites = pendingInvitations(all, now).length;
	const leaving = leavingEvents.value;
	const listed = listRows(
		visibleEvents(all, invitesOn, hiddenClassesAt(props.address)),
		now,
		selected,
	);
	const { groups, loose } = groupByRoutine(listed, routines);

	/**
	 * Bring one row to the middle of the lane's scroller — its own scroll, never the page's. A row in
	 * full view stays where it is, so a short list opens at its top. Measured from the two boxes rather
	 * than `offsetTop`, which counts from whichever ancestor is positioned.
	 */
	function centreRow(id: string, behavior: ScrollBehavior): void {
		const scroller = scrollRef.current;
		// The full row, not the glyph the closed lane shows for the same entry.
		const row = scroller?.querySelector<HTMLElement>(`.cal-up[data-event-id="${CSS.escape(id)}"]`);
		if (!scroller || !row) return;
		const top = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
		if (top >= 0 && top + row.offsetHeight <= scroller.clientHeight) return;
		const at = top + scroller.scrollTop;
		scroller.scrollTo({ top: at - (scroller.clientHeight - row.offsetHeight) / 2, behavior });
	}

	/** Land a dragged row: into a routine, which it then shows open, or out of the one it was in. */
	function dropEntry(drop: DragEndEvent): void {
		const event = dragged.peek();
		dragged.value = null;
		if (!event || drop.canceled || !drop.over) return;
		const routine = routines.find((r) => routineTarget(r.id) === drop.over) ?? null;
		if ((routine?.id ?? null) === (event.routineId ?? null)) return;
		if (!routine) {
			requestOrganise(event, leaveRoutine(event));
			return;
		}
		if (!openRoutines.peek().includes(routine.id)) {
			openRoutines.value = [...openRoutines.peek(), routine.id];
		}
		requestOrganise(event, joinRoutine(event, routine));
	}

	/**
	 * Name what a right-click landed on before the menu reads it: a row is its entry, a routine's own
	 * row is that routine, and anywhere else is the lane.
	 */
	function aim(e: TargetedMouseEvent<HTMLDivElement>): void {
		const el = e.target instanceof Element ? e.target : null;
		const id = el?.closest<HTMLElement>("[data-event-id]")?.dataset.eventId;
		const event = id ? all.find((x) => x.id === id) ?? null : null;
		const rid = event
			? undefined
			: el?.closest<HTMLElement>("[data-routine-id]")?.dataset.routineId;
		pointed.value = { event, routine: rid ? routines.find((r) => r.id === rid) ?? null : null };
	}

	/**
	 * A routine row's add: a new entry already in it, on its behaviour and cadence, through the same
	 * body handshake as New event. The routine unfolds, so the entry lands in view once it is saved.
	 */
	function addToRoutine(routine: Routine): void {
		if (!openRoutines.peek().includes(routine.id)) {
			openRoutines.value = [...openRoutines.peek(), routine.id];
		}
		requestCreateInRoutine(routine);
	}

	const narrowed = activeFilterCount(props.address) > 0 || calendarQuery.value.trim() !== "" ||
		invitesOn;
	const next = listed.filter((e) => e.end > now).slice(0, RAIL_ENTRIES);
	/** Nothing for either section to hold, so the lane says so once, in the middle. */
	const bare = listed.length === 0 && (narrowed || routines.length === 0);
	const emptyState = (inList = false) => (
		<EventsEmpty invitations={invitesOn} narrowed={narrowed} inList={inList} />
	);

	const laneMenu = laneRows(pointed.value.routine, routines, {
		create: requestCreateEntry,
		newRoutine: () => requestNewRoutine(),
		addToRoutine: (routine) => {
			if (routine || routines.length > 0) requestRoutineEntries(routine?.id ?? null);
			else requestNewRoutine((made) => requestRoutineEntries(made.id));
		},
	}, AUTHORING);

	const rowFor = (e: CalendarEvent) => (
		<DraggableRow
			key={e.id}
			event={e}
			repeat={repeatSentence(e, all, tz)}
			tz={tz}
			selected={e.id === selected}
			flashing={e.id === flashing}
			all={all}
			leaving={leaving.includes(e.id)}
			folds
		/>
	);

	// The list opens on what is next rather than on the oldest entry the page carries.
	useEffect(() => {
		const now = page?.now ?? Date.now();
		const next = loose.find((e) => e.end > now);
		if (next) centreRow(next.id, "auto");
	}, []);

	// A pick on the grid: unfold the section that holds its row, bring the row into view and let it
	// glow once.
	const flashing = laneSpotlight.value;
	useEffect(() => {
		if (!flashing) return;
		const inRoutine = groups.some((g) => g.members.some((m) => m.id === flashing));
		if (inRoutine) routinesSectionOpen.value = true;
		else if (loose.some((e) => e.id === flashing)) eventsSectionOpen.value = true;
		// A task, so the row the pick just selected has rendered before it is measured.
		setTimeout(() => centreRow(flashing, scrollBehaviorFor()), 0);
	}, [flashing]);

	return (
		<div class="cal-lanewrap" ref={laneRef} onContextMenuCapture={aim}>
			<DndContext
				onDragStart={(drag) => {
					dragged.value = all.find((e) => e.id === drag.active.id) ?? null;
				}}
				onDragEnd={dropEntry}
			>
				<MiddleLane
					label="Calendar"
					tabs={calendarTabs("agenda")}
					search={<AgendaSearch />}
					tools={<AgendaFilterMenu events={all} tz={tz} address={props.address} />}
					filters={<AgendaClassRow events={all} address={props.address} />}
					bodyProps={{ ref: scrollRef }}
					rail={next.length > 0
						? next.map((e) => <RailEntry key={e.id} event={e} tz={tz} />)
						: emptyState()}
					primary={{ label: "New event", shortLabel: "New", onClick: requestCreate }}
					secondary={{
						label: "Invitations",
						icon: <Icon name="mail" />,
						count: invites,
						pressed: invitesOn,
						onClick: () => setInvitationsOnly(!invitesOn),
					}}
					settings={calendarSettings()}
					collapse={laneCollapse()}
				>
					<EdgeScroll scrollRef={scrollRef} />
					{bare ? emptyState() : (
						<>
							<RoutineSection
								groups={groups}
								selected={selected}
								narrowed={narrowed}
								renderRow={rowFor}
								onAdd={AUTHORING.has("create") ? addToRoutine : undefined}
							/>
							<EventsSection>
								<LooseEntries>
									<LaneList label="Events" class="cal-lane__list">
										{loose.length > 0
											? loose.map(rowFor)
											: listed.length > 0
											? (
												<p class="cal-lane__hint">
													Everything listed is in a routine. Drag an entry here to take it out.
												</p>
											)
											: emptyState(true)}
									</LaneList>
								</LooseEntries>
							</EventsSection>
						</>
					)}
				</MiddleLane>
				<DragOverlay class="cal-up-ghost">
					{dragged.value
						? <span class="cal-up__title">{agendaRowTitle(dragged.value)}</span>
						: null}
				</DragOverlay>
			</DndContext>
			<EntryActionMenu
				surface={laneRef}
				target={pointed.value.event ? { event: pointed.value.event, range: null } : null}
				tz={tz}
				from="list"
				background={laneMenu}
			/>
			<RoutineEntriesDialog events={all} routines={routines} tz={tz} now={now} />
		</div>
	);
}

/**
 * Scrolls the lane's body while a row is held near its edge ({@link useLaneEdgeScroll}). A component of
 * its own because the hook reads the `DndContext` around the lane.
 */
function EdgeScroll({ scrollRef }: { scrollRef: RefObject<HTMLDivElement | null> }): null {
	useLaneEdgeScroll(scrollRef);
	return null;
}

/**
 * One coming entry on the closed lane: its class's glyph in the colour its card has on the grid, named
 * by a tooltip. A press picks it as the full row's does, and a right-click finds it by the same id.
 */
function RailEntry({ event, tz }: { event: CalendarEvent; tz: string }): JSX.Element {
	const box = useRef<HTMLDivElement>(null);
	return (
		<div ref={box} data-event-id={event.id}>
			<LaneRow
				label={agendaRowTitle(event)}
				subtitle={`${calendarTime.fmtDayLabel(event.start, tz)}, ${timesLabel(event, tz, true)}`}
				leading={
					<span
						class="cal-lane__glyph"
						style={styleVars({ "--cal-up-color": entryMark(event).paint })}
					>
						<Icon name={CLASS_ICON[entryClassOf(event)]} />
					</span>
				}
				onClick={() => {
					const at = box.current?.getBoundingClientRect();
					selectEvent(event, "list", at && { x: at.left, y: at.top, w: at.width, h: at.height });
				}}
			/>
		</div>
	);
}

/**
 * Nothing to list, in words that say why: nothing is waiting on an answer, the search and filters left
 * nothing, or there is nothing on the calendar yet. Each offers the way out it has, except inside the
 * Events section, where the Routines section above already carries New routine.
 */
function EventsEmpty(
	{ invitations, narrowed, inList }: { invitations: boolean; narrowed: boolean; inList: boolean },
): JSX.Element {
	if (invitations) {
		return (
			<LaneEmpty
				icon={<Icon name="inbox" />}
				title="No invitations"
				note="Anything you are invited to waits here for your answer."
				actions={<EmptyAction label="Show all events" onClick={() => setInvitationsOnly(false)} />}
			/>
		);
	}
	return narrowed
		? (
			<LaneEmpty
				icon={<Icon name="search" />}
				title="No events match"
				note="Nothing matches the search and filters you have set."
				actions={
					<EmptyAction
						label="Clear filters"
						onClick={() => {
							calendarQuery.value = "";
							resetFilters();
						}}
					/>
				}
			/>
		)
		: (
			<LaneEmpty
				icon={<Icon name="calendar" />}
				title="No events yet"
				note="New event, or a drag across the grid, puts one here."
				actions={inList
					? undefined
					: <EmptyAction label="New routine" onClick={() => requestNewRoutine()} />}
			/>
		);
}

/** The one quiet button under an empty state. */
function EmptyAction({ label, onClick }: { label: string; onClick: () => void }): JSX.Element {
	return (
		<Button size="sm" variant="outlined" severity="secondary" label={label} onClick={onClick} />
	);
}

/**
 * A lane row: the shared {@link AgendaRow}, draggable into and out of a routine when its reader may
 * organise it — by its whole row, and from the keyboard by its grip, since the row's own button is
 * already the pick and one control cannot be both.
 */
function DraggableRow(props: Omit<AgendaRowProps, "drag">): JSX.Element {
	const organisable = entryOrganisable(props.event);
	const drag = useDraggable({
		id: props.event.id,
		data: { type: ENTRY_DRAG },
		disabled: !organisable,
		roleDescription: "movable entry",
	});
	return (
		<AgendaRow
			{...props}
			drag={organisable
				? {
					setNodeRef: drag.setNodeRef,
					onPointerDown: drag.listeners.onPointerDown,
					onGripKeyDown: drag.listeners.onKeyDown,
					dragging: drag.isDragging.value,
					roleDescription: drag.attributes["aria-roledescription"],
				}
				: undefined}
		/>
	);
}
