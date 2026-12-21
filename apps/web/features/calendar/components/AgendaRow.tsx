import type { ComponentChildren, JSX, Ref, VNode } from "preact";
import { calendarTime } from "@projective/ui/calendar";
import { MetaLine } from "@projective/ui/display";
import { Tooltip } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { styleVars } from "@ui/core/style.ts";
import {
	AVAILABILITY_BEHAVIOR_SHORT,
	awaitsAnswer,
	type CalendarEvent,
	detectTimeClash,
} from "@projective/types/scheduling";
import { providerMarkFor } from "./provider-marks.tsx";
import { EventClashNote } from "./EventClashNote.tsx";
import {
	inspectPopover,
	openEventModal,
	selectEvent,
	sourceIsVisible,
} from "../core/calendar-state.ts";
import { timesLabel } from "../core/event-view.ts";
import { entryMark } from "../core/grid-marks.ts";

/** What a row calls an entry. A masked one has only its privacy-safe status. */
export function agendaRowTitle(event: CalendarEvent): string {
	if (!event.masked) return event.title;
	return event.status === "available"
		? "Available"
		: event.status === "tentative"
		? "Tentative"
		: "Busy";
}

/** A row's draggable bindings, for an entry its reader may move into a routine. */
export interface AgendaRowDrag {
	setNodeRef: (el: HTMLElement | null) => void;
	onPointerDown: (e: PointerEvent) => void;
	onGripKeyDown: (e: KeyboardEvent) => void;
	dragging: boolean;
	roleDescription?: string;
}

/** Props for {@link AgendaRow}. */
export interface AgendaRowProps {
	event: CalendarEvent;
	/** How it repeats, for the one row a series gets. */
	repeat: string | null;
	tz: string;
	selected: boolean;
	flashing: boolean;
	/** The whole agenda, read only by a row that clashes, to name what with. */
	all: readonly CalendarEvent[];
	/** Declined, and fading off the list. */
	leaving: boolean;
	/** The `/calendar` lane's row, which its compact state folds to a title: a tooltip says the rest. */
	folds?: boolean;
	/** Present when the row drags into a routine: by its whole row, and from the keyboard by its grip. */
	drag?: AgendaRowDrag;
	/** The row element, for a menu bound to a right-click on it. A row that drags binds `drag` instead. */
	rowRef?: Ref<HTMLDivElement>;
	/** What follows the row's marks: a team's or business's status, faces and menu (Decision #725). */
	trailing?: ComponentChildren;
}

/**
 * AgendaRow — one entry in an agenda list (the `/calendar` lane, a team's or business's Events tab):
 * what, when, and which calendars it is on.
 *
 * A borderless tonal row (§B.4): a dot in the colour its card is painted on the grid ({@link entryMark};
 * a ring where the card is an outline), the title, then the day and time as one Meta line in tabular
 * figures and, when there are any, its other facts as a second. Nothing is boxed or tagged (§B.11).
 *
 * The provider marks are the same stack the grid draws, so an entry recognised in the list is
 * recognisable in the grid. A masked block shows its privacy-safe status instead of a title, exactly
 * as it does everywhere else — the list is not a way around the projection.
 *
 * The row is a PICK, not a link: it opens the entry beside the grid and moves the grid onto it, and a
 * double-click opens it in the event modal (Decision #441). Where the entry lives (its engagement,
 * `href`) is one step further, from the details it opens. The row's rect is what a popover points from,
 * whenever the right panel is closed or its reader has things open that way.
 */
export function AgendaRow(props: AgendaRowProps): JSX.Element {
	const { event, repeat, tz, selected, flashing, all, leaving, drag } = props;
	const title = agendaRowTitle(event);
	const mark = entryMark(event);
	const when = [
		{ text: calendarTime.fmtDayLabel(event.start, tz), tabular: true },
		{ text: timesLabel(event, tz, true), tabular: true },
	];
	/*
	 * Paired, and filtered on the RESULT of the dispatcher rather than on a rendered component.
	 * `<ProviderMark …/>` is a VNode even when it draws nothing, so filtering on it kept the
	 * platform's own copy and put an empty pip on every row.
	 *
	 * Two suppressions, and each matches the grid so a row and its block never say different things:
	 * a MASKED entry draws none at all (§Part 1.4 allows it one fact — Available / Busy / Tentative —
	 * and which calendar it lives on is not that fact), and a calendar the reader has switched off
	 * draws none either, because a withdrawn layer must leave no trace on the entries it did not take
	 * with it.
	 */
	const marks: { source: string; mark: VNode }[] = [];
	for (const source of event.masked ? [] : event.sources ?? []) {
		if (!sourceIsVisible(source)) continue;
		const mark = providerMarkFor(source, 12);
		if (mark) marks.push({ source, mark });
	}

	const facts = [
		awaitsAnswer(event) ? "Invitation" : null,
		event.meta,
		repeat,
		event.availabilityBehavior && event.availabilityBehavior !== "disruptive"
			? AVAILABILITY_BEHAVIOR_SHORT[event.availabilityBehavior]
			: null,
	];

	const pick = (
		<button
			type="button"
			class="cal-up__link"
			aria-current={selected ? "true" : undefined}
			onClick={(e) => {
				const box = e.currentTarget.getBoundingClientRect();
				selectEvent(event, "list", { x: box.left, y: box.top, w: box.width, h: box.height });
			}}
			onDblClick={() => {
				inspectPopover.value = null;
				openEventModal(event.id);
			}}
		>
			<span class="cal-up__body">
				<span
					class="cal-up__dot"
					data-hollow={mark.hollow ? "true" : undefined}
					style={styleVars({ "--cal-up-color": mark.paint })}
					aria-hidden="true"
				/>
				<span class="cal-up__title">{title}</span>
				<MetaLine as="span" size="xs" class="cal-up__when" items={when} />
				<MetaLine as="span" size="xs" class="cal-up__meta" items={facts} />
				{event.clashCount
					? (
						<EventClashNote
							clashes={detectTimeClash({ ...event, excludeId: event.id }, all).clashes}
							span={event}
							tz={tz}
						/>
					)
					: null}
			</span>
		</button>
	);

	return (
		<div
			class="cal-up"
			data-kind={event.kind}
			data-event-id={event.id}
			data-selected={selected ? "true" : undefined}
			data-flash={flashing ? "true" : undefined}
			data-dragging={drag?.dragging ? "true" : undefined}
			data-leaving={leaving ? "true" : undefined}
			ref={drag ? drag.setNodeRef : props.rowRef}
			onPointerDown={drag?.onPointerDown}
		>
			{props.folds
				? (
					<Tooltip
						content={[title, ...when.map((w) => w.text)].join(" · ")}
						placement="right"
						whenTruncated
						describes={false}
					>
						{pick}
					</Tooltip>
				)
				: pick}
			{marks.length > 0
				? (
					<span class="cal-up__sources" aria-hidden="true">
						{marks.map((m) => <span class="cal-up__source" key={m.source}>{m.mark}</span>)}
					</span>
				)
				: null}
			{drag
				? (
					<button
						type="button"
						class="cal-up__grip"
						aria-label={`Move ${title} to a routine`}
						aria-roledescription={drag.roleDescription}
						onKeyDown={drag.onGripKeyDown}
					>
						<Icon name="grip" size="xs" />
					</button>
				)
				: null}
			{props.trailing}
		</div>
	);
}
