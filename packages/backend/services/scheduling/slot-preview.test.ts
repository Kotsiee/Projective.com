import { assert, assertEquals } from "@std/assert";
import {
	type AvailabilityRuleDraft,
	type BookableSlot,
	type IsoDate,
	type PublicCallOffer,
	type SavePresetInput,
	type SlotPreview,
	type SlotPreviewInput,
	SlotPreviewSchema,
	type SlotQuery,
} from "@projective/types/scheduling";
import type { ReadActor } from "../read-actor.ts";
import { ScheduleBackendService, type SlotPreviewDeps } from "./ScheduleBackendService.ts";
import { buildGrid, type GridSource } from "./slot-grid.ts";
import type { PreviewContext } from "./live-slot-preview.ts";
import {
	CALLS_WEEKLY_NOTE,
	draftGridSource,
	followsTemplate,
	NO_SCHEDULE_NOTE,
	NO_SEATS_NOTE,
	NOBODY_LIBRARY_NOTE,
	pickOption,
	previewOptions,
	UNPUBLISHED_NOTE,
} from "./slot-preview.ts";
import { COMPILE_HORIZON_DAYS } from "./preset-model.ts";

/**
 * slot-preview_test — "Preview bookable slots" (Decision #702) over stubbed reads: the preview of an
 * unchanged default template IS the discovery-call handshake's grid, an edit moves the slots the way
 * a save would, a following service books against the template compiled, and every refusal is the
 * one Save gives.
 */

// #region Fixtures
const TZ = "Europe/London";
/** Monday 2 March 2026, 08:00 GMT: the notice floor (12 h) lands at 20:00 the same day. */
const NOW = Date.parse("2026-03-02T08:00:00Z");
const OWNER: ReadActor & { accessToken: string } = {
	userId: "5c4d7a10-0000-4000-8000-0000000000a1",
	contextId: "",
	contextType: "personal",
	accessToken: "token",
};
const DEFAULT_ID = "5c4d7a10-0000-4000-8000-0000000000d1";
const LIBRARY_ID = "5c4d7a10-0000-4000-8000-0000000000d2";

const OFFER: PublicCallOffer = {
	acceptsCalls: true,
	courtesyEnabled: true,
	courtesyDurationMinutes: 20,
	paidEnabled: true,
	paidDurationMinutes: 45,
	feeAmountMinor: 7500,
	feeCurrency: "GBP",
	agendaRequired: false,
	platforms: [],
};

function rule(
	over: Partial<AvailabilityRuleDraft> & Pick<AvailabilityRuleDraft, "id">,
): AvailabilityRuleDraft {
	return {
		effect: "add",
		pattern: { type: "weekly", days: [1, 2, 3, 4, 5], interval: 1 },
		condition: { unlessWeekdays: [] },
		bands: [{ start: 540, end: 1020 }],
		startsOn: "2026-01-05" as IsoDate,
		endsOn: null,
		priority: 50,
		label: "",
		active: true,
		fee: null,
		colorToken: null,
		...over,
	};
}

function template(
	rules: AvailabilityRuleDraft[],
	over: Partial<SavePresetInput> = {},
): SavePresetInput {
	return {
		id: DEFAULT_ID,
		name: "Weekdays",
		description: "",
		timezone: TZ,
		isDefault: true,
		scope: "library",
		blueprintId: null,
		rules,
		...over,
	};
}

/** The stored schedule as a booker reads it: weekdays 09:00–17:00, the column-default guards. */
function source(over: Partial<GridSource> = {}): GridSource {
	return {
		timezone: TZ,
		bands: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
		blackouts: [],
		busy: [],
		rules: {
			minNoticeMinutes: 720,
			maxAdvanceDays: 45,
			bufferBeforeMinutes: 0,
			bufferAfterMinutes: 10,
		},
		closedReason: null,
		...over,
	};
}

function context(over: Partial<PreviewContext> = {}): PreviewContext {
	return {
		schedule: { owner: { type: "user", id: OWNER.userId }, timezone: TZ, published: true },
		offer: OFFER,
		services: [],
		livePresetIds: new Set([DEFAULT_ID, LIBRARY_ID]),
		...over,
	};
}

function ask(draft: SavePresetInput, over: Partial<SlotPreviewInput> = {}): SlotPreviewInput {
	return { draft, from: NOW, days: 7, booker: null, ...over };
}

function deps(
	ctx: PreviewContext,
	read: GridSource = source(),
	over: Partial<SlotPreviewDeps> = {},
): Partial<SlotPreviewDeps> {
	return {
		now: NOW,
		context: () => Promise.resolve(ctx),
		source: () => Promise.resolve(read),
		...over,
	};
}

async function preview(
	input: SlotPreviewInput,
	d: Partial<SlotPreviewDeps>,
): Promise<SlotPreview> {
	const res = await ScheduleBackendService.previewSlots(input, OWNER, d);
	assertEquals(res.status, 200, res.message);
	assert(res.data);
	// The answer is the Zod SSOT's shape, every time.
	SlotPreviewSchema.parse(res.data);
	return res.data;
}

function flat(p: SlotPreview): BookableSlot[] {
	return Object.values(p.grid?.slots ?? {}).flat().sort((a, b) => a.startsAt - b.startsAt);
}

const at = (iso: string) => Date.parse(iso);
// #endregion

// #region Pure parts
Deno.test("followsTemplate: a live binding decides; none, or an archived one, follows the default", () => {
	const live = new Set([DEFAULT_ID, LIBRARY_ID]);
	const library = { id: LIBRARY_ID, isDefault: false };
	const fallback = { id: DEFAULT_ID, isDefault: true };
	assert(followsTemplate({ presetId: LIBRARY_ID }, library, live));
	assert(!followsTemplate({ presetId: LIBRARY_ID }, fallback, live));
	assert(followsTemplate({ presetId: null }, fallback, live));
	assert(!followsTemplate({ presetId: null }, library, live));
	// Bound to a preset since archived: the gate falls back to the default.
	assert(followsTemplate({ presetId: "archived" }, fallback, live));
	assert(!followsTemplate({ presetId: "archived" }, library, live));
});

Deno.test("previewOptions: calls only on the default and only as offered, then services by title", () => {
	const services = [{ slug: "svc-b", title: "Workshop" }, { slug: "svc-a", title: "Audit" }];
	assertEquals(
		previewOptions({ isDefault: true }, OFFER, services).map((o) => [o.key, o.label]),
		[
			["call:courtesy", "Free call"],
			["call:paid", "Paid call"],
			["service:svc-a", "Audit"],
			["service:svc-b", "Workshop"],
		],
	);
	assertEquals(
		previewOptions({ isDefault: false }, OFFER, services).map((o) => o.key),
		["service:svc-a", "service:svc-b"],
	);
	assertEquals(
		previewOptions({ isDefault: true }, { ...OFFER, paidEnabled: false }, []).map((o) => o.key),
		["call:courtesy"],
	);
	assertEquals(previewOptions({ isDefault: true }, null, []), []);
});

Deno.test("pickOption: the asked booker while it still books the template, else the first", () => {
	const options = previewOptions({ isDefault: true }, OFFER, []);
	assertEquals(pickOption(options, { kind: "call", callType: "paid" })?.key, "call:paid");
	assertEquals(
		pickOption(options, { kind: "service", listingId: "svc-gone" })?.key,
		"call:courtesy",
	);
	assertEquals(pickOption([], null), null);
});

Deno.test("draftGridSource: a closed schedule stays closed whatever the template says", () => {
	const closed = source({
		closedReason: "This provider has not published their availability yet.",
	});
	const drafted = draftGridSource(closed, template([rule({ id: "r1" })]), "call", NOW);
	assertEquals(drafted.source, closed);
});

Deno.test("draftGridSource: a service path compiles the template over the save's horizon", () => {
	const drafted = draftGridSource(source(), template([rule({ id: "r1" })]), "service", NOW);
	const compiled = drafted.source.compiled;
	assert(compiled);
	assertEquals(compiled.from, "2026-03-02");
	assertEquals(
		compiled.through,
		new Date(at("2026-03-02T00:00:00Z") + COMPILE_HORIZON_DAYS * 86_400_000).toISOString().slice(
			0,
			10,
		),
	);
	assertEquals(compiled.spans[0], {
		start: at("2026-03-02T09:00:00Z"),
		end: at("2026-03-02T17:00:00Z"),
	});
	// A call never reads the compiled preset.
	assertEquals(draftGridSource(source(), template([]), "call", NOW).source.compiled, null);
});
// #endregion

// #region The dry run
Deno.test("previewSlots: an unchanged default template previews exactly the handshake's grid", async () => {
	const p = await preview(ask(template([rule({ id: "r1" })])), deps(context()));
	assertEquals(p.chosen, "call:courtesy");
	assertEquals(p.note, null);
	// What `BookingBackendService.slots` answers a courtesy-call booker for the same window.
	const query: SlotQuery = {
		subjectId: "discovery-call",
		purpose: "discovery_call",
		timezone: TZ,
		from: NOW,
		days: 7,
		callType: "courtesy",
	};
	const handshake = buildGrid(query, source(), {
		purpose: "discovery_call",
		subjectId: "discovery-call",
		sessionCount: 1,
		durationMinutes: 20,
		seatsPerSession: null,
		now: NOW,
	});
	assertEquals(p.grid, handshake);
	// 20-minute calls every 30 minutes (10-minute buffer), from Tuesday: Monday is inside the notice.
	const slots = flat(p);
	assertEquals(slots.find((s) => s.available)?.startsAt, at("2026-03-03T09:00:00Z"));
	assertEquals(slots[1].startsAt - slots[0].startsAt, 30 * 60_000);
});

Deno.test("previewSlots: the week asked for is the week answered, though the rail starts later", async () => {
	// Tuesday evening: the notice floor is Wednesday, so the booking rail runs Wednesday to Tuesday.
	const tuesdayEvening = at("2026-03-03T18:00:00Z");
	const monday = at("2026-03-02T00:00:00Z");
	const p = await preview(
		ask(template([rule({ id: "r1" })]), { from: monday }),
		deps(context(), source(), { now: tuesdayEvening }),
	);
	assertEquals(p.grid?.days.map((d) => d.key), [
		"2026-03-04",
		"2026-03-05",
		"2026-03-06",
		"2026-03-07",
		"2026-03-08",
	]);
	assertEquals(Object.keys(p.grid?.slots ?? {}).sort(), ["2026-03-04", "2026-03-05", "2026-03-06"]);
	assert(flat(p).every((s) => s.startsAt < at("2026-03-09T00:00:00Z")));
});

Deno.test("previewSlots: an unsaved edit moves the slots — a Saturday rule opens Saturday", async () => {
	const draft = template([
		rule({ id: "r1" }),
		rule({
			id: "r2",
			pattern: { type: "weekly", days: [6], interval: 1 },
			bands: [{ start: 600, end: 660 }],
		}),
	]);
	const p = await preview(ask(draft), deps(context()));
	const saturday = flat(p).filter((s) => new Date(s.startsAt).getUTCDay() === 6);
	assertEquals(saturday.map((s) => new Date(s.startsAt).toISOString()), [
		"2026-03-07T10:00:00.000Z",
		"2026-03-07T10:30:00.000Z",
	]);
	assert(saturday.every((s) => s.available));
});

Deno.test("previewSlots: the paid call cuts the hours at its own length", async () => {
	const p = await preview(
		ask(template([rule({ id: "r1" })]), { booker: { kind: "call", callType: "paid" } }),
		deps(context()),
	);
	assertEquals(p.chosen, "call:paid");
	assertEquals(p.grid?.durationMinutes, 45);
});

Deno.test("previewSlots: calls see only the default's weekly part, and the preview says so", async () => {
	const draft = template([
		rule({ id: "r1" }),
		rule({
			id: "r2",
			effect: "subtract",
			pattern: { type: "weekly", days: [3], interval: 1 },
			bands: [{ start: 720, end: 780 }],
		}),
	]);
	const p = await preview(ask(draft), deps(context()));
	assertEquals(p.note, CALLS_WEEKLY_NOTE);
	// The block does not reach a call: Wednesday 12:00 is still offered.
	assert(flat(p).some((s) => s.startsAt === at("2026-03-04T12:00:00Z")));
});

Deno.test("previewSlots: a following service books against the template compiled", async () => {
	const draft = template(
		[rule({
			id: "r1",
			pattern: { type: "weekly", days: [2], interval: 1 },
			bands: [{ start: 600, end: 720 }],
		})],
		{ id: LIBRARY_ID, isDefault: false },
	);
	const p = await preview(
		ask(draft),
		deps(
			context({
				services: [
					{ slug: "svc-follows", title: "Audit", presetId: LIBRARY_ID },
					{ slug: "svc-other", title: "Elsewhere", presetId: DEFAULT_ID },
				],
			}),
			source({ busy: [{ start: at("2026-03-10T10:30:00Z"), end: at("2026-03-10T10:45:00Z") }] }),
			{
				listingGrid: (id) =>
					Promise.resolve(
						id === "svc-follows"
							? {
								purpose: "session" as const,
								input: { sessionCount: 1, durationMinutes: 60, seatsPerSession: null },
							}
							: null,
					),
			},
		),
	);
	// Calls never book a library template; only the service bound to it does.
	assertEquals(p.options.map((o) => o.key), ["service:svc-follows"]);
	assertEquals(p.grid?.durationMinutes, 60);
	// The stored weekday hours no longer decide: one hour fits 10:00–12:00 at a 70-minute step.
	assertEquals(flat(p).map((s) => [new Date(s.startsAt).toISOString(), s.reason]), [
		["2026-03-03T10:00:00.000Z", null],
	]);
	const later = await preview(
		ask(draft, { from: at("2026-03-09T00:00:00Z") }),
		deps(
			context({ services: [{ slug: "svc-follows", title: "Audit", presetId: LIBRARY_ID }] }),
			source({ busy: [{ start: at("2026-03-10T10:30:00Z"), end: at("2026-03-10T10:45:00Z") }] }),
			{
				listingGrid: () =>
					Promise.resolve({
						purpose: "session" as const,
						input: { sessionCount: 1, durationMinutes: 60, seatsPerSession: null },
					}),
			},
		),
	);
	// Existing commitments still hold their time.
	assertEquals(flat(later).map((s) => s.reason), ["taken"]);
});

Deno.test("previewSlots: a cohort with no seat to offer shows every time as full", async () => {
	const p = await preview(
		ask(template([rule({ id: "r1" })]), { booker: { kind: "service", listingId: "svc-cohort" } }),
		deps(
			context({ services: [{ slug: "svc-cohort", title: "Workshop", presetId: null }] }),
			source(),
			{
				listingGrid: () =>
					Promise.resolve({
						purpose: "cohort" as const,
						input: { sessionCount: 1, durationMinutes: 90, seatsPerSession: 0 },
					}),
			},
		),
	);
	assertEquals(p.chosen, "service:svc-cohort");
	assertEquals(p.note, NO_SEATS_NOTE);
	assert(flat(p).filter((s) => s.startsAt > NOW + 720 * 60_000).every((s) => s.reason === "full"));
});

Deno.test("previewSlots: no schedule, unpublished, and nobody booking all answer a sentence, not a grid", async () => {
	const none = await preview(
		ask(template([rule({ id: "r1" })])),
		deps(context({ schedule: null })),
	);
	assertEquals([none.grid, none.note, none.options], [null, NO_SCHEDULE_NOTE, []]);

	const draft = template([rule({ id: "r1" })]);
	const hidden = await preview(
		ask(draft),
		deps(
			context({
				schedule: { owner: { type: "user", id: OWNER.userId }, timezone: TZ, published: false },
			}),
		),
	);
	assertEquals([hidden.grid, hidden.note], [null, UNPUBLISHED_NOTE]);
	assertEquals(hidden.options.length, 2);

	const lonely = await preview(
		ask(template([rule({ id: "r1" })], { id: LIBRARY_ID, isDefault: false })),
		deps(context()),
	);
	assertEquals([lonely.grid, lonely.chosen, lonely.note], [null, null, NOBODY_LIBRARY_NOTE]);
});

Deno.test("previewSlots: the template is judged as Save judges it", async () => {
	const zone = await ScheduleBackendService.previewSlots(
		ask(template([rule({ id: "r1" })], { timezone: "America/New_York" })),
		OWNER,
		deps(context()),
	);
	assertEquals(zone.status, 422);
	assertEquals(zone.errors, { timezone: "Presets use your schedule's time zone (Europe/London)." });

	const overlap = await ScheduleBackendService.previewSlots(
		ask(
			template([rule({ id: "r1", bands: [{ start: 540, end: 720 }, { start: 660, end: 900 }] })]),
		),
		OWNER,
		deps(context()),
	);
	assertEquals(overlap.status, 422);
	assertEquals(overlap.errors, { "rules.0": "Two times in this rule overlap." });
});

Deno.test("previewSlots: 401 without a session, 503 when a read could not answer", async () => {
	const guest = await ScheduleBackendService.previewSlots(
		ask(template([rule({ id: "r1" })])),
		{ userId: "", contextId: "", contextType: "personal" },
		deps(context()),
	);
	assertEquals(guest.status, 401);

	const blind = await ScheduleBackendService.previewSlots(
		ask(template([rule({ id: "r1" })])),
		OWNER,
		deps(context(), source(), { source: () => Promise.resolve(undefined) }),
	);
	assertEquals(blind.status, 503);

	const listing = await ScheduleBackendService.previewSlots(
		ask(template([rule({ id: "r1" })], { id: LIBRARY_ID, isDefault: false })),
		OWNER,
		deps(
			context({ services: [{ slug: "svc-a", title: "Audit", presetId: LIBRARY_ID }] }),
			source(),
			{
				listingGrid: () => Promise.resolve(undefined),
			},
		),
	);
	assertEquals(listing.status, 503);

	const thrown = await ScheduleBackendService.previewSlots(
		ask(template([rule({ id: "r1" })])),
		OWNER,
		{ now: NOW, context: () => Promise.reject(new Error("db down")) },
	);
	assertEquals(thrown.status, 503);
});
// #endregion
