import {
	addDaysInZone,
	type CallType,
	dateInZone,
	evaluate,
	joinTouchingBands,
	type PublicCallOffer,
	type SavePresetInput,
	type SlotGrid,
	type SlotPreview,
	type SlotPreviewBooker,
	slotPreviewKey,
	type SlotPreviewOption,
	zonedMidnight,
} from "@projective/types/scheduling";
import type { CompiledAvailability, GridBand, GridSource, Span } from "./slot-grid.ts";
import { COMPILE_HORIZON_DAYS, compileWindow, mirrorProjection } from "./preset-model.ts";

/**
 * slot-preview — the PURE half of "Preview bookable slots" (Decision #702): what saving an unsaved
 * template would change about the grid a booker is shown, and who would be shown it.
 *
 * The preview never estimates. `ScheduleBackendService.previewSlots` reads the owner's published
 * schedule through the same reader the Book modal and the discovery-call handshake use, and this
 * module swaps in ONLY the two things a save rewrites — exactly as the save path writes them:
 *
 *  - **the weekly bands**, when the template is (or becomes) the default: its weekly part, projected
 *    by the one `mirrorProjection` the save mirrors through, touching bands joined as the gate's
 *    `fn_band_covers` reads them. Discovery calls book against these bands and nothing else.
 *  - **the compiled occurrences**, for a service that follows the template: the template evaluated
 *    from the owner's today over the compile horizon, blackouts cut, as `compilePreset` writes them.
 *
 * Everything else — blackouts, busy time, the notice floor, the horizon, the buffers, the cadence —
 * stays the schedule's own, and the one `buildGrid` decides every slot. So a slot the preview draws is
 * a slot the gate would accept the moment the template is saved.
 */

// #region The template
/** The slice of a save payload a preview reads. */
export type PreviewTemplate = Pick<SavePresetInput, "id" | "isDefault" | "timezone" | "rules">;

/** Which path a booking takes through the gate: the weekly bands, or the listing's compiled preset. */
export type PreviewPath = SlotPreviewBooker["kind"];
// #endregion

// #region Who books
/** A session service the schedule's owner sells, with the preset it is bound to (`null`: none). */
export interface PreviewService {
	/** The `svc-` slug — the `listingId` a preview names. */
	slug: string;
	title: string;
	/** `service_blueprints.availability_preset_id`. */
	presetId: string | null;
}

/**
 * Whether a service books against the template once it is saved — `scheduling.fn_preset_for_blueprint`
 * read forward: a service bound to a LIVE preset follows that preset, and one bound to nothing (or to
 * a preset since archived) follows whichever template is the default.
 */
export function followsTemplate(
	service: Pick<PreviewService, "presetId">,
	template: Pick<PreviewTemplate, "id" | "isDefault">,
	livePresetIds: ReadonlySet<string>,
): boolean {
	const bound = service.presetId !== null && livePresetIds.has(service.presetId);
	return bound ? service.presetId === template.id : template.isDefault;
}

/** How long a call of one flavour runs — the length the handshake's grid cuts the hours into. */
export function callMinutesOf(offer: PublicCallOffer, callType: CallType): number {
	return callType === "paid" ? offer.paidDurationMinutes : offer.courtesyDurationMinutes;
}

/**
 * Every way the template is booked once saved: the host's calls first — only on the default, whose
 * weekly part is what a call books into, and only the flavours the public offer lists — then the
 * services that follow it, by title.
 */
export function previewOptions(
	template: Pick<PreviewTemplate, "isDefault">,
	offer: PublicCallOffer | null,
	services: readonly Pick<PreviewService, "slug" | "title">[],
): SlotPreviewOption[] {
	const options: SlotPreviewOption[] = [];
	const add = (booker: SlotPreviewBooker, label: string) =>
		options.push({ key: slotPreviewKey(booker), booker, label });
	if (template.isDefault && offer) {
		if (offer.courtesyEnabled) add({ kind: "call", callType: "courtesy" }, "Free call");
		if (offer.paidEnabled) add({ kind: "call", callType: "paid" }, "Paid call");
	}
	for (const s of [...services].sort((a, b) => a.title.localeCompare(b.title))) {
		add({ kind: "service", listingId: s.slug }, s.title);
	}
	return options;
}

/** The option a preview draws: the one asked for while it still books the template, else the first. */
export function pickOption(
	options: readonly SlotPreviewOption[],
	asked: SlotPreviewBooker | null,
): SlotPreviewOption | null {
	const key = asked ? slotPreviewKey(asked) : null;
	return options.find((o) => o.key === key) ?? options[0] ?? null;
}
// #endregion

// #region The draft as a grid source
/** The weekly bands a default template is mirrored into, joined as the gate joins them. */
export function draftWeeklyBands(
	template: Pick<PreviewTemplate, "timezone" | "rules">,
	now: number,
): { bands: GridBand[]; full: boolean } {
	const projection = mirrorProjection(template, dateInZone(now, template.timezone));
	return {
		bands: joinTouchingBands(projection.bands.map((b): GridBand => ({
			weekday: b.weekday,
			startMinute: b.startMinute,
			endMinute: b.endMinute,
		}))),
		full: projection.full,
	};
}

/**
 * The template compiled as a save compiles it: from the owner's today over {@link COMPILE_HORIZON_DAYS},
 * with time off cut out of it.
 */
export function draftCompiled(
	template: Pick<PreviewTemplate, "timezone" | "rules">,
	blackouts: readonly Span[],
	now: number,
): CompiledAvailability {
	const tz = template.timezone;
	const window = compileWindow(dateInZone(now, tz), COMPILE_HORIZON_DAYS, tz);
	const spans = evaluate(
		{ timezone: tz, rules: template.rules },
		window.range,
		blackouts.map((b) => ({ startsAt: b.start, endsAt: b.end })),
	).map((o): Span => ({ start: o.startsAt, end: o.endsAt }));
	return { from: window.range.from, through: window.range.to, spans };
}

/** A schedule read with the template saved into it, and whether calls see all of the template. */
export interface DraftedSource {
	source: GridSource;
	/**
	 * `false` when the template is the default and some active rule of it has no weekly-band form, so
	 * the calls the weekly bands serve do not see all of it; `true` otherwise.
	 */
	callsSeeAll: boolean;
}

/**
 * The grid source a booker on `path` would be judged against once the template is saved. A closed
 * schedule stays closed: no template opens a schedule its owner has not published.
 */
export function draftGridSource(
	source: GridSource,
	template: PreviewTemplate,
	path: PreviewPath,
	now: number,
): DraftedSource {
	if (source.closedReason !== null) return { source, callsSeeAll: true };
	const weekly = template.isDefault ? draftWeeklyBands(template, now) : null;
	return {
		source: {
			...source,
			bands: weekly?.bands ?? source.bands,
			compiled: path === "service" ? draftCompiled(template, source.blackouts, now) : null,
		},
		callsSeeAll: weekly?.full ?? true,
	};
}
// #endregion

// #region Sentences
/** No schedule has ever been saved for the owner. */
export const NO_SCHEDULE_NOTE =
	"Save this template first: nobody can book you until there is a schedule.";
/** The schedule is not published, so a booker is offered nothing whatever the template says. */
export const UNPUBLISHED_NOTE =
	"Your schedule isn't published, so bookers are offered no times. Publish it to take bookings.";
/** A default template that nothing books: calls are off and no service follows it. */
export const NOBODY_DEFAULT_NOTE =
	"Nothing books against these hours yet: calls are off and no session service follows them.";
/** Any other template nothing books. */
export const NOBODY_LIBRARY_NOTE =
	"Nothing books against this template yet. Link a session service to it, or make it your default.";
/** Calls read only the default's weekly part (`mirrorProjection.full`). */
export const CALLS_WEEKLY_NOTE =
	"Calls only see this template's weekly hours. Dated, repeating-less-often and blocking rules don't reach them.";
/** A group session whose cohort has no seat left to offer (or none enrolling). */
export const NO_SEATS_NOTE = "No cohort has a seat to offer, so every time shows as full.";
/** A following service that turns out not to be booked from a schedule. */
export const NOT_SCHEDULED_NOTE = "That service isn't booked from a schedule.";

/** A preview with no grid, and the sentence saying why. */
export function noGrid(options: SlotPreviewOption[], note: string): SlotPreview {
	return { options, chosen: null, grid: null, note };
}
// #endregion

// #region Window
/**
 * The grid cut to the days the preview asked for. The booking rail starts at the requested day or
 * the notice floor, whichever is later, and then runs its full length, so a week asked for on its
 * Tuesday evening comes back as Wednesday to the next Tuesday. The studio draws one week, so the days
 * past it would be counted and listed for a week the grid does not show. Days are cut in the zone the
 * rail was bucketed in.
 */
export function clipGrid(grid: SlotGrid, from: number, days: number): SlotGrid {
	const tz = grid.viewerTimezone;
	const end = addDaysInZone(zonedMidnight(from, tz), days, tz);
	const kept = grid.days.filter((d) => d.startsAt < end);
	if (kept.length === grid.days.length) return grid;
	const keys = new Set(kept.map((d) => d.key));
	const pick = <T>(byDay: Record<string, T>): Record<string, T> =>
		Object.fromEntries(Object.entries(byDay).filter(([key]) => keys.has(key)));
	return { ...grid, days: kept, slots: pick(grid.slots), bands: pick(grid.bands) };
}
// #endregion
