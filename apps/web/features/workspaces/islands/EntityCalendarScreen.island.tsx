import type { JSX } from "preact";
import { untracked, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import "@features/calendar/styles/calendar-page.css";
import "@features/calendar/styles/calendar-chrome.css";
import { Calendar, type CalendarContextTarget, EventPopoverLayer } from "@projective/ui/calendar";
import { ConfirmDialog, InlineNotice, Toast } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { useMediaQuery } from "@projective/ui/navigation";
import { CONTEXT_PANEL_INFLOW_QUERY } from "@web/features/shell/core/context-panel-state.ts";
import {
	awaitsAnswer,
	type CalendarEvent,
	type CalendarEventKind,
	type CalendarPage,
	DEFAULT_CALENDAR_PREFS,
	withClashCounts,
} from "@projective/types/scheduling";
import type { WorkspaceKind } from "@projective/types/workspace";
import { EntityEntryMenu } from "@features/calendar/components/EntityEntryMenu.tsx";
import { renderInspectActions } from "@features/calendar/components/EventPopoverActions.tsx";
import { EventModal } from "@features/calendar/components/EventModal.tsx";
import { renderCalendarSource } from "@features/calendar/components/provider-marks.tsx";
import { type EventMode, eventStack } from "@features/calendar/core/event-view.ts";
import {
	type DevSeamState,
	type EventAccess,
	readDevSeam,
	resolveEventAccess,
	subscribeDevSeam,
} from "@features/calendar/core/event-access.ts";
import { deepLinkedEvent, invitationsFiltered } from "@features/calendar/core/event-deep-link.ts";
import { gridEvents } from "@features/calendar/core/grid-marks.ts";
import { timesMovable } from "@features/calendar/core/calendar-authoring.ts";
import {
	effectiveAuthoring,
	type EntityCalendarScope,
} from "@features/calendar/core/entity-agenda.ts";
import { duplicateSeed } from "@features/calendar/core/event-details.ts";
import { useCalendarComposer } from "@features/calendar/hooks/useCalendarComposer.ts";
import { entryToastHost } from "@features/calendar/hooks/useEntryClipboard.ts";
import { useCalendarViewMemory } from "@features/calendar/hooks/useCalendarViewMemory.ts";
import {
	calendarFocus,
	calendarInspectMode,
	calendarPage,
	calendarPresent,
	calendarSnapZoom,
	calendarView,
	calendarZoom,
	createClass,
	createRequest,
	deleteAsk,
	deselectEvent,
	duplicateAsk,
	eventReread,
	focusedAt,
	gridSpotlight,
	inspectInPanel,
	inspectPopover,
	invitationsOnly,
	leavingEvents,
	openEventModal,
	recolourRequest,
	remindersRequest,
	removeRequest,
	rightPanelOpen,
	selectedEventId,
	selectEvent,
	sourceIsVisible,
	timelineZoom,
	updateRequest,
	visibleEvents,
} from "@features/calendar/core/calendar-state.ts";
import {
	entityAgendaPage,
	entityCalendarView,
	entityEventTarget,
} from "../core/calendar-module-model.ts";

/**
 * EntityCalendarScreen — a team's or business's Calendar module (Decisions #308, #403, #725): the union
 * of the entity's projects' calendars and the entity's own private entries, laid out and worked as
 * `/calendar` is.
 *
 * The page is read server-side by the `[module]` route (`resolveEntityCalendar`), as the viewer, so
 * every meeting, stage due date and ticket deadline on it is one RLS let them see on its own project,
 * and every entry of the entity's own is one they see as its member. This is the BODY and nothing but
 * the grid: the console's header, footer and panel slots mount `/calendar`'s own header band, footer
 * rig and panel, which render in the frame, outside this tree, and read the page through
 * `calendarPage`, which this island publishes — one reader, one answer.
 *
 * A project's entry is answered and rescheduled from here as on its project, every write addressed to
 * that project (`entityEventTarget`), and it is created there, never here. The entity's own entries —
 * events and reminders no project or service owns — are created, moved, edited and deleted here by a
 * holder of `manage_calendar`, through the event door, on the entity's own calendar (`owner`). A
 * double-click, a drag or a slot's right-click starts one; anyone else gets no create affordance at all.
 */

// #region Props
export interface EntityCalendarScreenProps {
	kind: WorkspaceKind;
	name: string;
	/** The union, or `null` when it could not be read. */
	initial: CalendarPage | null;
	/** Why it could not be read. */
	initialError: string | null;
	/** How many projects the union was read across. */
	projectCount: number;
	/** The entity, its projects, and whether the viewer may author its own entries. */
	scope: EntityCalendarScope;
}
// #endregion

// #region Constants
/** How long a refused write stays on screen before it clears itself. */
const NOTICE_MS = 5_000;
/** A new entry opens on the next half hour, never at a ragged minute. */
const SLOT_MS = 30 * 60_000;
/** A new entry is an hour long until the reader says otherwise. */
const HOUR_MS = 3_600_000;

/** What an entity's own calendar can hold: an Event (`sync`) and a Reminder (`general`, no length). */
const CREATE_KINDS: { value: CalendarEventKind; label: string; instant?: boolean }[] = [
	{ value: "sync", label: "Event" },
	{ value: "general", label: "Reminder", instant: true },
];
// #endregion

/** An answer re-read on its project keeps the union's attribution and its meta line. */
function adopt(events: readonly CalendarEvent[], next: CalendarEvent): CalendarEvent {
	const held = events.find((e) => e.id === next.id);
	return held?.projectId ? { ...next, projectId: held.projectId, meta: held.meta } : next;
}

/**
 * Where a popover points when the view hands over no rect: the card that took the press, which holds
 * focus by now, or `null`, and the pick then docks in the panel.
 */
function focusedAnchor(surface: HTMLElement | null) {
	const el = document.activeElement;
	if (!(el instanceof HTMLElement) || !surface?.contains(el)) return null;
	const box = el.getBoundingClientRect();
	return { x: box.left, y: box.top, w: box.width, h: box.height };
}

export default function EntityCalendarScreen(props: EntityCalendarScreenProps): JSX.Element {
	const view = entityCalendarView(props);
	const page = props.initial ? entityAgendaPage(props.initial) : null;
	const viewerIsClient = props.initial?.viewerIsClient ?? props.kind === "business";
	const seam = useSignal<DevSeamState | null>(null);
	/** A refused write, in the refusal's own words. */
	const notice = useSignal<string | null>(null);
	const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const surfaceRef = useRef<HTMLDivElement>(null);
	const pointed = useSignal<CalendarContextTarget | null>(null);
	const confirmDelete = useSignal(false);
	const inflow = useMediaQuery(CONTEXT_PANEL_INFLOW_QUERY);
	const clockOrigin = useRef({ page: props.initial?.now ?? 0, wall: Date.now() });
	const clock = () =>
		(clockOrigin.current.page || clockOrigin.current.wall) +
		(Date.now() - clockOrigin.current.wall);

	function say(message: string): void {
		notice.value = message;
		if (noticeTimer.current !== null) clearTimeout(noticeTimer.current);
		noticeTimer.current = setTimeout(() => (notice.value = null), NOTICE_MS);
	}

	const composer = useCalendarComposer({
		initial: page?.events ?? [],
		kind: "sync",
		timezone: () => page?.timezone ?? "UTC",
		// Only the entity's own entries are ever written through it; a project's entry is the modal's.
		persist: true,
		owner: { kind: props.scope.kind, handle: props.scope.handle },
		onRefuse: say,
	});
	const { events } = composer;

	/** Drawing grants nothing: the event door refuses a write the viewer cannot make. */
	const canAuthor = effectiveAuthoring(props.scope.canAuthor, seam.value?.calendarAuthoring);

	useCalendarViewMemory();

	useEffect(() => {
		invitationsOnly.value = invitationsFiltered(globalThis.location?.search ?? "");
		if (page) calendarPage.value = page;
		const apply = () => {
			seam.value = readDevSeam();
		};
		apply();
		// `?event=<id>` opens that occurrence in the inspector, on its week, when it is on the calendar.
		const linked = deepLinkedEvent(globalThis.location?.search ?? "", events.peek());
		if (linked) {
			calendarFocus.value = linked.start;
			inspectInPanel(linked);
		}
		const unsubscribe = subscribeDevSeam(apply);
		// The page is a module signal the frame's regions share, so it goes when this tree does.
		return () => {
			unsubscribe();
			calendarPage.value = null;
			selectedEventId.value = null;
			inspectPopover.value = null;
			deleteAsk.value = null;
			eventStack.close();
			if (noticeTimer.current !== null) clearTimeout(noticeTimer.current);
		};
	}, []);

	// #region Handshakes with the frame's regions
	/** The session's writes travel to the regions that read the page. */
	useSignalEffect(() => {
		const list = events.value;
		const current = calendarPage.peek();
		if (current) calendarPage.value = { ...current, events: withClashCounts(list) };
	});

	/** An entry the inspector re-read: an answer given in the panel. */
	useSignalEffect(() => {
		const next = eventReread.value;
		if (!next) return;
		eventReread.value = null;
		composer.serverUpdate(adopt(events.peek(), next));
	});

	/** The inspector's Delete. */
	useSignalEffect(() => {
		const id = removeRequest.value;
		if (!id) return;
		removeRequest.value = null;
		remove(id);
	});

	/** An in-place edit from the inspector: only the entity's own entries are edited here. */
	useSignalEffect(() => {
		const next = updateRequest.value;
		if (!next) return;
		updateRequest.value = null;
		if (!next.projectId) composer.update(next);
	});

	/** The reader's own alerts, from the inspector, on any entry they sit on. */
	useSignalEffect(() => {
		const asked = remindersRequest.value;
		if (!asked) return;
		remindersRequest.value = null;
		composer.setReminders(asked.event, asked.reminders);
	});

	/** A colour picked in the inspector: the entity's own entries carry one. */
	useSignalEffect(() => {
		const asked = recolourRequest.value;
		if (asked.length === 0) return;
		recolourRequest.value = [];
		for (const { event, accent } of asked) if (!event.projectId) composer.recolour(event, accent);
	});

	/** A menu's Delete, from the grid or a panel row, waits on the one confirmation. */
	useSignalEffect(() => {
		if (!deleteAsk.value) return;
		confirmDelete.value = true;
	});

	/** A menu's Duplicate opens the composer on a copy; nothing is saved until the viewer saves it. */
	useSignalEffect(() => {
		const from = duplicateAsk.value;
		if (!from) return;
		duplicateAsk.value = null;
		if (!canAuthor) return;
		untracked(() => composer.expandCreate(from, from.title, from.kind, duplicateSeed(from)));
	});

	/** An open popover follows the entry it was opened on, and goes when the entry does. */
	useSignalEffect(() => {
		const list = events.value;
		const shown = inspectPopover.peek();
		if (shown?.kind !== "event") return;
		const fresh = list.find((e) => e.id === shown.event.id);
		if (!fresh) inspectPopover.value = null;
		else if (fresh !== shown.event) inspectPopover.value = { ...shown, event: fresh };
	});
	// #endregion

	function remove(id: string): void {
		composer.remove(id);
		if (selectedEventId.peek() === id) deselectEvent();
	}

	/** The developer's inspector override, else the default: no entity carries a reader's prefs. */
	const inspectMode = (seam.value?.calendarInspect !== "auto" && seam.value?.calendarInspect) ||
		DEFAULT_CALENDAR_PREFS.inspectMode;
	useEffect(() => {
		calendarInspectMode.value = inspectMode;
	}, [inspectMode]);

	/** The footer's New event: a blank on the reader's focus, never behind the clock. */
	useEffect(() => {
		if (createRequest.value === 0 || !canAuthor) return;
		const start = Math.max(focusedAt(page), Math.ceil(clock() / SLOT_MS) * SLOT_MS);
		const reminder = CREATE_KINDS.find((k) => k.instant);
		if (createClass.peek() === "reminder" && reminder) {
			composer.expandCreate({ start, end: start }, "", reminder.value);
		} else {
			composer.expandCreate({ start, end: start + HOUR_MS }, "");
		}
	}, [createRequest.value]);

	if (!page) {
		return (
			<div class="cal-surface cal-surface--full cal-surface--empty" data-kind={props.kind}>
				<p class="cal-surface__empty" role="alert">{props.initialError ?? view.failedNote}</p>
			</div>
		);
	}

	const leaving = leavingEvents.value;
	/*
	 * The engine knows nothing of RSVPs, so the answer waiting on the reader becomes its two words; and
	 * nothing of the door, so an entry whose move the door would refuse — every project's entry, and an
	 * own entry once someone can vote on its time — is marked `fixed` and its drag stays a click.
	 */
	const shown = visibleEvents(events.value).map((e) => {
		const ghost = awaitsAnswer(e);
		const gone = leaving.includes(e.id);
		const fixed = !timesMovable(e);
		return ghost || gone || fixed ? { ...e, ghost, leaving: gone, fixed } : e;
	});
	const open = eventStack.top.value;
	const framed = composer.resolve(open);
	const own = framed ? !framed.projectId : false;
	const target = framed ? (own ? { scope: "personal" as const } : entityEventTarget(framed)) : null;
	const access: EventAccess = resolveEventAccess({ viewerIsClient }, seam.value);
	const renderSource = (source: string) =>
		sourceIsVisible(source) ? renderCalendarSource(source) : null;
	/** A click opens beside the grid only while the panel is there to hold it (Decision #441). */
	const directOpen = inspectMode === "panel" && rightPanelOpen(inflow);
	/** An entry the union could not attribute has no project to answer on, so it opens where it lives. */
	const opensHere = (e: CalendarEvent) => Boolean(e.projectId) || e.viewerIsMember === true;

	return (
		<div
			class="cal-surface cal-surface--full"
			data-kind={props.kind}
			ref={surfaceRef}
			// Cleared before the grid reports, so a press the grid can't resolve never reuses a stale one.
			onContextMenuCapture={() => (pointed.value = null)}
		>
			{events.value.length === 0
				? (
					<InlineNotice
						class="cal-surface__inline"
						icon={<Icon name="info" size="sm" />}
						text={canAuthor ? `${view.emptyNote} ${view.authorNote}` : view.emptyNote}
						align="start"
					/>
				)
				: null}
			{notice.value
				? (
					<InlineNotice
						class="cal-surface__inline"
						icon={<Icon name="warning" size="sm" />}
						text={notice.value}
						align="start"
						assertive
					/>
				)
				: null}
			<Calendar
				events={gridEvents(shown)}
				spotlight={gridSpotlight}
				present={calendarPresent}
				directOpen={directOpen}
				renderEventActions={renderInspectActions}
				timezone={page.timezone}
				view={calendarView.value}
				zoom={calendarZoom}
				timelineZoom={timelineZoom}
				snapZoom={calendarSnapZoom.value}
				focus={focusedAt(page)}
				hideSidePanel
				hideHeader
				canCreate={canAuthor}
				renderSource={renderSource}
				storageKey="pj.calendar.entity"
				onViewChange={(v) => (calendarView.value = v)}
				onFocusChange={(ms) => (calendarFocus.value = ms)}
				compose={composer.compose}
				onQuickCreate={canAuthor ? composer.quickCreate : undefined}
				onExpandCreate={canAuthor ? composer.expandCreate : undefined}
				onMoveEvent={canAuthor
					? (ev, range) => composer.moveEvent(ev as CalendarEvent, range)
					: undefined}
				onOpenEvent={(ev) => {
					const event = ev as CalendarEvent;
					if (!opensHere(event)) {
						if (event.href) globalThis.location.assign(event.href);
						return;
					}
					selectEvent(
						event,
						"grid",
						calendarView.peek() === "month" ? focusedAnchor(surfaceRef.current) : null,
					);
				}}
				onEventDoubleClick={(ev) => {
					const event = ev as CalendarEvent;
					if (!opensHere(event)) return;
					inspectPopover.value = null;
					openEventModal(event.id);
				}}
				onContextTarget={(t) => (pointed.value = t)}
			/>
			<EventPopoverLayer
				state={inspectPopover}
				tz={page.timezone}
				hour12
				renderEventActions={renderInspectActions}
				onOpenEvent={(ev) => inspectInPanel(ev as CalendarEvent)}
			/>
			<EntityEntryMenu
				scope={props.scope}
				canAuthor={canAuthor}
				from="grid"
				surface={surfaceRef}
				target={pointed.value}
				onCreateAt={(range) =>
					composer.expandCreate(
						range.allDay ? range : { start: range.start, end: range.start + HOUR_MS },
						"",
					)}
			/>
			<ConfirmDialog
				visible={confirmDelete}
				header="Delete this entry?"
				message={`Delete this entry from ${props.scope.name}'s calendar? Its members stop seeing it.`}
				acceptLabel="Delete"
				rejectLabel="Keep"
				acceptSeverity="danger"
				onAccept={() => {
					const ev = deleteAsk.peek();
					deleteAsk.value = null;
					if (ev) remove(ev.id);
				}}
				onReject={() => (deleteAsk.value = null)}
			/>
			{entryToastHost.value ? <Toast position="bottom-center" /> : null}

			{open && framed && target
				? (
					<EventModal
						key={open.uid}
						uid={open.uid}
						mode={(open.input?.mode ?? "view") as EventMode}
						initialTab={open.input?.tab}
						initialFocus={open.input?.focus}
						event={framed}
						tz={page.timezone}
						hour12
						nowMs={page.now}
						access={access}
						target={target}
						editable={own && canAuthor}
						createKinds={canAuthor ? CREATE_KINDS : []}
						canBook={false}
						onClose={composer.close}
						onMinimise={own ? composer.minimise : undefined}
						onSubmit={(ev, reach) => {
							if (own) composer.submit(ev, reach);
							else composer.serverUpdate(adopt(events.peek(), ev));
						}}
						onBook={() => {}}
						onServerUpdate={(ev) => composer.serverUpdate(adopt(events.peek(), ev))}
						onServerRemove={composer.serverRemove}
						onDelete={own && canAuthor ? (ev) => remove(ev.id) : undefined}
						onReminders={composer.setReminders}
						onRecolour={own && canAuthor ? composer.recolour : undefined}
					/>
				)
				: null}
		</div>
	);
}
