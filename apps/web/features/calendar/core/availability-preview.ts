import type {
	BookableSlot,
	SlotPreview,
	SlotPreviewBooker,
	SlotPreviewInput,
} from "@projective/types/scheduling";
import type { CalendarSlotMark, CalendarViewMode } from "@ui/calendar/core/types.ts";
import { weekDays } from "@ui/calendar/core/time.ts";
import type { Preset as SchedulerPreset } from "@ui/calendar/islands/availability-scheduler/types.ts";
import { saveInputOf } from "@features/catalogue/core/availability-model.ts";

/**
 * availability-preview — the pure half of "Preview bookable slots" on `/calendar?view=availability`
 * (Decision #702): what one state of the page asks the server, and how an answer is drawn and spoken.
 * The signals, the request and the hook are `availability-preview-state.ts`.
 *
 * The window is the Week grid’s own (Monday-first, `weekDays`) around the focus, in the template’s
 * zone, so the Day view reads the same week it scrolls through. Month asks nothing (it draws no marks),
 * and a template Save would refuse is not previewed: Save’s own reason is the answer.
 */

/** Where the preview stands. `loading` keeps the last answer, so the marks do not flicker on an edit. */
export type SlotPreviewState =
	| { status: "idle" }
	| { status: "loading"; last: SlotPreview | null }
	| { status: "ready"; preview: SlotPreview }
	| { status: "error"; message: string };

/** The answer on screen — the settled one, or the one a request in flight is replacing. */
export function shownPreview(state: SlotPreviewState): SlotPreview | null {
	return state.status === "ready" ? state.preview : state.status === "loading" ? state.last : null;
}

// #region Pure parts
/** What one request asks, or why there is nothing to ask. */
export type PreviewAsk =
	| { kind: "ask"; input: SlotPreviewInput }
	| { kind: "skip"; reason: string | null };

/** The week the grid shows around `focus`, as the preview's `from` and `days`. */
export function previewWindow(focus: number, timezone: string): { from: number; days: number } {
	return { from: weekDays(focus, timezone)[0], days: 7 };
}

/**
 * The request for one state of the page. Off, nothing open, or Month: nothing to ask and nothing to
 * say. A template Save would refuse: nothing to ask, and Save's own reason is what the reader sees.
 */
export function previewAskOf(
	on: boolean,
	preset: SchedulerPreset | null,
	view: CalendarViewMode,
	focus: number,
	booker: SlotPreviewBooker | null,
): PreviewAsk {
	if (!on || !preset || view === "month") return { kind: "skip", reason: null };
	const save = saveInputOf(preset);
	if (!save.ok) return { kind: "skip", reason: save.message };
	return {
		kind: "ask",
		input: {
			draft: save.input,
			...previewWindow(focus, preset.timezone),
			timezone: preset.timezone,
			booker,
		},
	};
}

/** Why a slot is drawn HELD: the schedule offers the time, but a commitment already has it. */
const HELD: ReadonlySet<BookableSlot["reason"]> = new Set(["taken", "full"]);

/** Every slot a booker sees as offered (open) or spoken for (held), ascending. Others are not drawn. */
export function previewSlots(preview: SlotPreview | null): BookableSlot[] {
	if (!preview?.grid) return [];
	return Object.values(preview.grid.slots).flat()
		.filter((s) => s.available || HELD.has(s.reason))
		.sort((a, b) => a.startsAt - b.startsAt);
}

/** The grid's marks for an answer. */
export function slotMarksOf(preview: SlotPreview | null): CalendarSlotMark[] {
	return previewSlots(preview).map((s) => ({
		start: s.startsAt,
		end: s.endsAt,
		open: s.available,
	}));
}

/** The chosen booker's label ("Free call", "Audit"), or `null` when nobody books the template. */
export function chosenLabel(preview: SlotPreview | null): string | null {
	if (!preview?.chosen) return null;
	return preview.options.find((o) => o.key === preview.chosen)?.label ?? null;
}

/**
 * The one line the band shows and the studio announces: the counts for the booker, else the reason
 * there are none. A caveat the server attached ("calls see only …") is appended, never dropped.
 */
export function previewSummary(state: SlotPreviewState): string {
	if (state.status === "idle") return "";
	if (state.status === "error") return state.message;
	const preview = shownPreview(state);
	if (!preview) return "Finding slots…";
	if (!preview.grid) return preview.note ?? "Nothing books this template.";
	if (preview.grid.closed) return preview.grid.closedReason ?? "This schedule takes no bookings.";
	const slots = previewSlots(preview);
	const open = slots.filter((s) => s.available).length;
	const held = slots.length - open;
	const who = chosenLabel(preview);
	const counts = `${open} open slot${open === 1 ? "" : "s"}${held ? `, ${held} held` : ""}`;
	const line = who ? `${who}: ${counts} this week` : `${counts} this week`;
	return preview.note ? `${line}. ${preview.note}` : line;
}

/** One day of the spoken list: its label and its slots as times. */
export interface PreviewDay {
	key: string;
	label: string;
	times: Array<{ id: string; text: string }>;
}

/** The answer as days of times, in the template's zone — the accessible twin of the marks. */
export function previewDays(preview: SlotPreview | null, timezone: string): PreviewDay[] {
	if (!preview?.grid) return [];
	const day = new Intl.DateTimeFormat("en-GB", {
		timeZone: timezone,
		weekday: "long",
		day: "numeric",
		month: "long",
	});
	const time = new Intl.DateTimeFormat("en-GB", {
		timeZone: timezone,
		hour: "2-digit",
		minute: "2-digit",
	});
	const shown = new Set(previewSlots(preview).map((s) => s.id));
	return preview.grid.days.flatMap((d) => {
		const slots = (preview.grid?.slots[d.key] ?? []).filter((s) => shown.has(s.id));
		if (slots.length === 0) return [];
		return [{
			key: d.key,
			label: day.format(d.startsAt),
			times: slots.map((s) => ({
				id: s.id,
				text: `${time.format(s.startsAt)}–${time.format(s.endsAt)}${s.available ? "" : " (held)"}`,
			})),
		}];
	});
}
// #endregion
