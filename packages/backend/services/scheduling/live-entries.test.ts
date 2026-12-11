import { assert, assertEquals, assertRejects } from "@std/assert";
import type { EntryFields } from "@projective/types/scheduling";
import type { ReadActor } from "../read-actor.ts";
import { ScheduleBackendService } from "./ScheduleBackendService.ts";
import {
	createEntries,
	type EntryDeps,
	type EntryRow,
	hostRefusal,
	ownerRefusal,
	removeEntry,
	setEntryReminders,
	updateEntry,
} from "./live-entries.ts";
import { fakeSeriesDoor, stubSchedulingClient, type StubStore } from "./scheduling-stub-client.ts";

/**
 * live-entries_test — a host's own `/calendar` entries over a stub database: a past create is refused
 * with the composer's own words, edit and delete are the host's alone (past or not), a delete is a
 * soft archive, and a write the RLS policy refuses is answered `403` with nothing written.
 */

// #region Fixtures
const HOST: ReadActor & { accessToken: string } = {
	userId: "0a0a0a0a-0000-4000-8000-000000000001",
	contextId: "",
	contextType: "personal",
	accessToken: "token",
};
const OTHER = "0b0b0b0b-0000-4000-8000-000000000002";
const MINE = "5c4d7a10-0000-4000-8000-000000000001";
const THEIRS = "5c4d7a10-0000-4000-8000-000000000002";
const ENTRY = "e0e0e0e0-0000-4000-8000-000000000001";
const NOW = Date.parse("2026-10-25T10:00:00Z");
const HOUR = 3_600_000;

function store(): StubStore {
	return {
		schedules: [
			{ id: MINE, owner_type: "user", owner_id: HOST.userId, timezone: "Europe/London" },
			{ id: THEIRS, owner_type: "user", owner_id: OTHER, timezone: "Europe/London" },
		],
		events: [{
			id: ENTRY,
			schedule_id: MINE,
			project_id: null,
			title: "Dentist",
			status: "confirmed",
			starts_at: new Date(NOW - 48 * HOUR).toISOString(),
			ends_at: new Date(NOW - 47 * HOUR).toISOString(),
			archived_at: null,
		}],
	};
}

/** The `Manage scheduling events` policy, over the stub: the row's schedule is `ownerId`'s. */
function rlsAs(s: StubStore, ownerId: string) {
	return {
		events: (row: Record<string, unknown>) =>
			!row.project_id &&
			s.schedules.some((x) => x.id === row.schedule_id && x.owner_id === ownerId),
	};
}

function stack(s: StubStore, rlsOwner = HOST.userId, rpc: Parameters<typeof stubSchedulingClient>[1] = {}) {
	const stub = stubSchedulingClient(s, rpc, rlsAs(s, rlsOwner));
	const reread: EntryDeps["reread"] = (ids) =>
		Promise.resolve(ids.map((id) => ({ id, title: "", kind: "general", start: 0, end: 0 })));
	return { ...stub, deps: { db: stub.client, reread, now: NOW } satisfies EntryDeps };
}

const fields = (start: number, over: Partial<EntryFields> = {}): EntryFields => ({
	title: "Focus",
	kind: "general",
	start,
	end: start + HOUR,
	...over,
});
// #endregion

// #region Create
Deno.test("create: a past start is written like any other", async () => {
	const s = store();
	const { deps } = stack(s);
	const before = s.events.length;
	const res = await createEntries(
		{ entries: [fields(NOW - 2 * HOUR), fields(NOW - HOUR)] },
		HOST,
		deps,
	);
	assert(res.ok);
	assertEquals(s.events.length, before + 2);
});

Deno.test("create: today's all-day entry is creatable after midnight; an end before its start is not", async () => {
	const { deps } = stack(store());
	const midnight = Date.parse("2026-10-25T00:00:00Z");
	const allDay = { ...fields(midnight), end: midnight + 24 * HOUR, allDay: true };
	assert((await createEntries({ entries: [allDay] }, HOST, deps)).ok);
	const backwards = await createEntries(
		{ entries: [{ ...fields(NOW + HOUR), end: NOW }] },
		HOST,
		deps,
	);
	assertEquals(backwards.status, 422);
});

Deno.test("create: a series is one insert on the caller's own schedule, answered as re-read", async () => {
	const s = store();
	const { deps } = stack(s);
	const res = await createEntries(
		{ entries: [fields(NOW + HOUR), fields(NOW + 25 * HOUR, { location: "  " })] },
		HOST,
		deps,
	);
	assertEquals(res.status, 201);
	const made = s.events.slice(1);
	assertEquals(made.length, 2);
	for (const row of made) {
		assertEquals(row.schedule_id, MINE);
		assertEquals(row.created_by, HOST.userId);
		assertEquals(row.status, "confirmed");
	}
	assertEquals(made[1].location, null);
	assertEquals(res.data?.events.map((e) => e.id), made.map((r) => r.id));
});

Deno.test("create: the agenda is stored sanitised — script and handlers gone, the editor's tags kept", async () => {
	const s = store();
	const { deps } = stack(s);
	const agenda = "<p>Bring <strong>notes</strong></p><script>alert(1)</script>" +
		'<img src=x onerror="alert(1)"><p onclick="alert(1)">Q&amp;A</p>';
	const res = await createEntries(
		{
			entries: [
				fields(NOW + HOUR, { description: agenda }),
				fields(NOW + 2 * HOUR, { description: "<p><br></p>" }),
			],
		},
		HOST,
		deps,
	);
	assert(res.ok, res.message);
	const [made, blank] = s.events.slice(1);
	assertEquals(made.description, "<p>Bring <strong>notes</strong></p><p>Q&amp;A</p>");
	// An emptied editor's markup is no agenda at all.
	assertEquals(blank.description, null);
});

Deno.test("create: the first entry opens an unpublished schedule in the profile's zone", async () => {
	const s = store();
	s.schedules = s.schedules.filter((x) => x.owner_id !== HOST.userId);
	const { deps } = stack(s, HOST.userId, {
		get_own_private_profile: () => ({ data: [{ timezone: "Asia/Tokyo" }] }),
	});
	const res = await createEntries({ entries: [fields(NOW + HOUR)] }, HOST, deps);
	assert(res.ok);
	const opened = s.schedules.find((x) => x.owner_id === HOST.userId);
	assertEquals(opened?.timezone, "Asia/Tokyo");
	assertEquals(opened?.is_published, undefined);
	assertEquals(s.events.at(-1)?.schedule_id, opened?.id);
});

Deno.test("create: a zone it cannot read opens no schedule, so the default is never fixed on one", async () => {
	const s = store();
	s.schedules = s.schedules.filter((x) => x.owner_id !== HOST.userId);
	const { deps } = stack(s, HOST.userId, {
		get_own_private_profile: () => ({ error: { code: "42501", message: "denied" } }),
	});
	await assertRejects(() => createEntries({ entries: [fields(NOW + HOUR)] }, HOST, deps));
	assertEquals(s.schedules.filter((x) => x.owner_id === HOST.userId), []);
});
// #endregion

// #region The room
const ROOM = { provider: "zoom", link: null, passcode: null } as const;

Deno.test("connected: an entry from a connected calendar is read-only, whoever's schedule it is on", async () => {
	const s = store();
	s.events[0].source_connection_id = "33333333-3333-4333-8333-333333333333";
	const { deps } = stack(s);
	const edit = await updateEntry({ eventId: ENTRY, ...fields(NOW + HOUR) }, HOST, deps);
	const del = await removeEntry({ eventId: ENTRY }, HOST, deps);
	assertEquals([edit.status, del.status], [403, 403]);
	assertEquals(s.events[0].title, "Dentist");
	assertEquals(s.events[0].archived_at, null);
});

Deno.test("room: a saved entry's room goes through the door, once for a whole series", async () => {
	const { deps, calls } = stack(store());
	const res = await createEntries(
		{ entries: [fields(NOW + HOUR), fields(NOW + 25 * HOUR)], room: ROOM },
		HOST,
		deps,
	);
	assert(res.ok, res.message);
	const doors = calls.filter((c) => c.name === "set_entry_room");
	assertEquals(doors.length, 1);
	assertEquals((doors[0].args.p_events as string[]).length, 2);
	assertEquals(doors[0].args.p_provider, "zoom");
});

Deno.test("room: an edit that says nothing leaves it alone, and null takes it away", async () => {
	const { deps, calls } = stack(store());
	await updateEntry({ eventId: ENTRY, ...fields(NOW + HOUR) }, HOST, deps);
	assertEquals(calls.filter((c) => c.name === "set_entry_room").length, 0);

	await updateEntry({ eventId: ENTRY, ...fields(NOW + HOUR), room: null }, HOST, deps);
	const [door] = calls.filter((c) => c.name === "set_entry_room");
	assertEquals(door.args.p_provider, null);
	assertEquals(door.args.p_events, [ENTRY]);
});

Deno.test("room: a refused room does not lose the saved entry", async () => {
	const { deps } = stack(store(), HOST.userId, {
		set_entry_room: () => ({ error: { code: "42501", message: "no" } }),
	});
	const res = await updateEntry({ eventId: ENTRY, ...fields(NOW + HOUR), room: ROOM }, HOST, deps);
	assert(res.ok, res.message);
});
// #endregion

// #region Host-only edit and delete
Deno.test("edit: the host edits their own entry even though it is in the past", async () => {
	const s = store();
	const { deps } = stack(s);
	const res = await updateEntry(
		{ eventId: ENTRY, ...fields(NOW - 72 * HOUR, { title: "Dentist (moved)" }) },
		HOST,
		deps,
	);
	assert(res.ok, res.message);
	assertEquals(s.events[0].title, "Dentist (moved)");
	assertEquals(s.events[0].starts_at, new Date(NOW - 72 * HOUR).toISOString());
});

// #endregion

// #region Editing a series (Decision #712)
/** Wednesday 28 October 2026, 09:00 in London (GMT by then): the series' first occurrence. */
const WED = Date.parse("2026-10-28T09:00:00Z");
const WEEK = 168 * HOUR;
/** The master, then its three occurrences. */
const SERIES = [0, 1, 2, 3].map((i) => `5e5e5e5e-0000-4000-8000-00000000000${i}`);
const iso = (ms: number) => new Date(ms).toISOString();

/** A weekly Wednesday "Standup" of four on the host's schedule, beside the store's own entry. */
function seriesStore(): StubStore {
	const s = store();
	s.events.push(...SERIES.map((id, i) => ({
		id,
		schedule_id: MINE,
		project_id: null,
		kind: "general",
		title: "Standup",
		status: "confirmed",
		starts_at: iso(WED + i * WEEK),
		ends_at: iso(WED + i * WEEK + HOUR),
		archived_at: null,
		recurrence_rule: i === 0 ? "FREQ=WEEKLY;BYDAY=WE;WKST=MO;COUNT=4" : null,
		recurrence_parent_id: i === 0 ? null : SERIES[0],
		recurrence_exdates: [],
	})));
	return s;
}

/** The series' live rows, by start, as `[id, starts_at]`. */
function liveSeries(s: StubStore, anchor = SERIES[0]) {
	return s.events
		.filter((r) => !r.archived_at && (r.id === anchor || r.recurrence_parent_id === anchor))
		.sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
}

const row = (s: StubStore, id: string) =>
	s.events.find((r) => r.id === id) as Record<string, unknown>;

function seriesStack(s: StubStore) {
	return stack(s, HOST.userId, fakeSeriesDoor());
}

Deno.test("series: a new rule on a saved series re-lays it — the rows keep their ids, new slots are laid", async () => {
	const s = seriesStore();
	const res = await updateEntry(
		{
			eventId: SERIES[1],
			...fields(WED + WEEK),
			title: "Standup",
			scope: "series",
			recurrenceRule: "FREQ=WEEKLY;BYDAY=WE;WKST=MO;COUNT=6",
		},
		HOST,
		seriesStack(s).deps,
	);
	assert(res.ok, res.message);
	assertEquals(row(s, SERIES[0]).recurrence_rule, "FREQ=WEEKLY;BYDAY=WE;WKST=MO;COUNT=6");
	const live = liveSeries(s);
	assertEquals(live.map((r) => r.starts_at), [0, 1, 2, 3, 4, 5].map((i) => iso(WED + i * WEEK)));
	assertEquals(live.slice(0, 4).map((r) => r.id), SERIES);
	assertEquals(res.data?.removed, []);
	assertEquals(res.data?.series.length, 5);
});

Deno.test("series: a rule that lays fewer takes the rest off, unlinked, and says which", async () => {
	const s = seriesStore();
	const res = await updateEntry(
		{
			eventId: SERIES[0],
			...fields(WED, { title: "Standup" }),
			scope: "series",
			recurrenceRule: "FREQ=WEEKLY;BYDAY=WE;WKST=MO;COUNT=2",
		},
		HOST,
		seriesStack(s).deps,
	);
	assert(res.ok, res.message);
	assertEquals(liveSeries(s).map((r) => r.id), SERIES.slice(0, 2));
	assertEquals(res.data?.removed, SERIES.slice(2));
	for (const id of SERIES.slice(2)) {
		assertEquals([row(s, id).status, row(s, id).recurrence_parent_id], ["cancelled", null]);
	}
});

Deno.test("series: what is set on one occurrence reaches every one — title, place, time, length, room, alerts", async () => {
	const s = seriesStore();
	const { deps, calls } = seriesStack(s);
	const at = WED + 2 * WEEK + HOUR;
	const res = await updateEntry(
		{
			eventId: SERIES[2],
			...fields(at, { title: "Sync", location: "Room 4", end: at + 2 * HOUR }),
			scope: "series",
			room: ROOM,
			reminders: [HOUR_EMAIL],
		},
		HOST,
		deps,
	);
	assert(res.ok, res.message);
	const live = liveSeries(s);
	assertEquals(live.map((r) => r.id), SERIES);
	for (const [i, r] of live.entries()) {
		assertEquals([r.title, r.location], ["Sync", "Room 4"]);
		assertEquals([r.starts_at, r.ends_at], [
			iso(WED + i * WEEK + HOUR),
			iso(WED + i * WEEK + 3 * HOUR),
		]);
	}
	assertEquals(row(s, SERIES[0]).recurrence_rule, "FREQ=WEEKLY;BYDAY=WE;WKST=MO;COUNT=4");
	const [door] = calls.filter((c) => c.name === "set_entry_room");
	assertEquals(new Set(door.args.p_events as string[]), new Set(SERIES));
	assertEquals((s.event_reminders ?? []).map((r) => r.event_id).sort(), [...SERIES].sort());
	assertEquals(
		res.data?.series.map((e) => e.id).sort(),
		SERIES.filter((id) => id !== SERIES[2]).sort(),
	);
});

Deno.test("series: a day moved on one occurrence moves the whole series, and its rule turns with it", async () => {
	const s = seriesStore();
	const at = WED + WEEK + 24 * HOUR;
	const res = await updateEntry(
		{ eventId: SERIES[1], ...fields(at, { title: "Standup" }), scope: "series" },
		HOST,
		seriesStack(s).deps,
	);
	assert(res.ok, res.message);
	assertEquals(row(s, SERIES[0]).recurrence_rule, "FREQ=WEEKLY;BYDAY=TH;WKST=MO;COUNT=4");
	assertEquals(
		liveSeries(s).map((r) => [r.id, r.starts_at]),
		SERIES.map((id, i) => [id, iso(WED + i * WEEK + 24 * HOUR)]),
	);
});

Deno.test("detach: one occurrence leaves with its edit, and the series keeps a gap on its date", async () => {
	const s = seriesStore();
	const at = WED + 2 * WEEK;
	const res = await updateEntry(
		{ eventId: SERIES[2], ...fields(at + 2 * HOUR, { title: "One-off" }), scope: "occurrence" },
		HOST,
		seriesStack(s).deps,
	);
	assert(res.ok, res.message);
	assertEquals(row(s, SERIES[2]).recurrence_parent_id, null);
	assertEquals([row(s, SERIES[2]).title, row(s, SERIES[2]).starts_at], [
		"One-off",
		iso(at + 2 * HOUR),
	]);
	assertEquals(row(s, SERIES[0]).recurrence_exdates, ["2026-11-11"]);
	assertEquals(liveSeries(s).map((r) => [r.id, r.title]), [
		[SERIES[0], "Standup"],
		[SERIES[1], "Standup"],
		[SERIES[3], "Standup"],
	]);
	assertEquals(res.data?.removed, []);
});

Deno.test("detach: a later series edit never reaches the detached entry, nor lays its date again", async () => {
	const s = seriesStore();
	const { deps } = seriesStack(s);
	const at = WED + 2 * WEEK;
	await updateEntry(
		{ eventId: SERIES[2], ...fields(at + 2 * HOUR, { title: "One-off" }), scope: "occurrence" },
		HOST,
		deps,
	);
	const res = await updateEntry(
		{
			eventId: SERIES[1],
			...fields(WED + WEEK + HOUR, { title: "Weekly sync" }),
			scope: "series",
			recurrenceRule: "FREQ=WEEKLY;BYDAY=WE;WKST=MO;COUNT=6",
		},
		HOST,
		deps,
	);
	assert(res.ok, res.message);
	assertEquals([row(s, SERIES[2]).title, row(s, SERIES[2]).starts_at], [
		"One-off",
		iso(at + 2 * HOUR),
	]);
	assertEquals(row(s, SERIES[2]).recurrence_parent_id, null);
	const live = liveSeries(s);
	assertEquals(live.every((r) => r.title === "Weekly sync"), true);
	assertEquals(
		live.map((r) => String(r.starts_at).slice(0, 10)),
		["2026-10-28", "2026-11-04", "2026-11-18", "2026-11-25", "2026-12-02"],
	);
	assertEquals(row(s, SERIES[0]).recurrence_exdates, ["2026-11-11"]);

	// And the other way round: an edit to the detached entry is its own.
	const own = await updateEntry(
		{ eventId: SERIES[2], ...fields(at + 3 * HOUR, { title: "Moved one-off" }), scope: "series" },
		HOST,
		deps,
	);
	assert(own.ok, own.message);
	assertEquals(liveSeries(s).every((r) => r.title === "Weekly sync"), true);
	assertEquals(row(s, SERIES[2]).title, "Moved one-off");
});

Deno.test("detach: the master leaves too — the series moves onto an archived copy that keeps its first date", async () => {
	const s = seriesStore();
	const { deps } = seriesStack(s);
	const res = await updateEntry(
		{ eventId: SERIES[0], ...fields(WED + HOUR, { title: "Kick-off" }), scope: "occurrence" },
		HOST,
		deps,
	);
	assert(res.ok, res.message);
	assertEquals([row(s, SERIES[0]).recurrence_rule, row(s, SERIES[0]).title], [null, "Kick-off"]);
	const copy = s.events.find((r) => r.id === row(s, SERIES[1]).recurrence_parent_id);
	assert(copy && copy.archived_at && copy.recurrence_rule);
	assertEquals(res.data?.series.map((e) => e.id).sort(), SERIES.slice(1).sort());

	const after = await updateEntry(
		{ eventId: SERIES[3], ...fields(WED + 3 * WEEK, { title: "Standup v2" }), scope: "series" },
		HOST,
		deps,
	);
	assert(after.ok, after.message);
	assertEquals(row(s, SERIES[0]).title, "Kick-off");
	const live = liveSeries(s, copy.id as string);
	assertEquals(live.map((r) => r.id), SERIES.slice(1));
	assertEquals(live.every((r) => r.title === "Standup v2"), true);
});

Deno.test("stop: taking the rule off from an occurrence keeps it, alone, and takes the rest off", async () => {
	const s = seriesStore();
	const res = await updateEntry(
		{
			eventId: SERIES[1],
			...fields(WED + WEEK, { title: "Last one" }),
			scope: "series",
			recurrenceRule: null,
		},
		HOST,
		seriesStack(s).deps,
	);
	assert(res.ok, res.message);
	assertEquals([row(s, SERIES[1]).recurrence_parent_id, row(s, SERIES[1]).archived_at], [
		null,
		null,
	]);
	assertEquals(row(s, SERIES[1]).title, "Last one");
	assertEquals(res.data?.removed, [SERIES[0], SERIES[2], SERIES[3]]);
	for (const id of res.data?.removed ?? []) assertEquals(row(s, id).status, "cancelled");
});

Deno.test("edit: without a scope an edit reaches its one row, and a rule is ignored", async () => {
	const s = seriesStore();
	const res = await updateEntry(
		{
			eventId: SERIES[1],
			...fields(WED + WEEK, { title: "Just this", recurrenceRule: "FREQ=DAILY" }),
		},
		HOST,
		seriesStack(s).deps,
	);
	assert(res.ok, res.message);
	assertEquals(row(s, SERIES[1]).title, "Just this");
	assertEquals(row(s, SERIES[2]).title, "Standup");
	assertEquals(row(s, SERIES[0]).recurrence_rule, "FREQ=WEEKLY;BYDAY=WE;WKST=MO;COUNT=4");
});

Deno.test("first cadence: a standalone entry takes a rule — its occurrences laid after it, alerts copied", async () => {
	const s = store();
	s.event_reminders = [{ event_id: ENTRY, user_id: HOST.userId, reminders: [HOUR_EMAIL] }];
	const start = NOW + HOUR;
	const res = await updateEntry(
		{
			eventId: ENTRY,
			...fields(start, { title: "Standup" }),
			scope: "series",
			recurrenceRule: "FREQ=DAILY;COUNT=3",
		},
		HOST,
		stack(s, HOST.userId, fakeSeriesDoor()).deps,
	);
	assert(res.ok, res.message);
	assertEquals(s.events[0].recurrence_rule, "FREQ=DAILY;COUNT=3");
	const laid = s.events.slice(1);
	assertEquals(laid.map((r) => r.starts_at), [iso(start + 24 * HOUR), iso(start + 48 * HOUR)]);
	for (const r of laid) {
		assertEquals([r.recurrence_parent_id, r.recurrence_rule, r.title], [ENTRY, null, "Standup"]);
	}
	assertEquals(res.data?.series.map((e) => e.id), laid.map((r) => r.id));
	// The host's own alerts on the entry go onto every occurrence it laid.
	assertEquals(s.event_reminders.length, 3);
	assertEquals(s.event_reminders[2].reminders, [HOUR_EMAIL]);
});

Deno.test("first cadence: an entry with guests takes none, and nothing is written", async () => {
	const s = store();
	s.event_attendees = [
		{ id: "a1", event_id: ENTRY, user_id: OTHER, role: "attendee", archived_at: null },
	];
	const { deps, calls } = stack(s, HOST.userId, fakeSeriesDoor());
	const res = await updateEntry(
		{
			eventId: ENTRY,
			...fields(NOW + HOUR, { title: "Renamed" }),
			scope: "series",
			recurrenceRule: "FREQ=DAILY",
		},
		HOST,
		deps,
	);
	assertEquals(res.status, 409);
	assertEquals(s.events.length, 1);
	assertEquals(s.events[0].title, "Dentist");
	assertEquals(calls.filter((c) => c.name === "write_series"), []);
});

Deno.test("series: a rule the expansion refuses is a 422 on the rule, and nothing is written", async () => {
	const s = seriesStore();
	const { deps, calls } = seriesStack(s);
	const res = await updateEntry(
		{
			eventId: SERIES[1],
			...fields(WED + WEEK),
			scope: "series",
			recurrenceRule: "FREQ=WEEKLY;COUNT=0",
		},
		HOST,
		deps,
	);
	assertEquals(res.status, 422);
	assertEquals(calls.filter((c) => c.name === "write_series"), []);
	assertEquals(row(s, SERIES[1]).title, "Standup");
});
// #endregion

// #region Host-only edit and delete, continued
Deno.test("edit: a new agenda is written sanitised, and an edit without one clears it", async () => {
	const s = store();
	const { deps } = stack(s);
	const edit = (description?: string) =>
		updateEntry({ eventId: ENTRY, ...fields(NOW + HOUR, { description }) }, HOST, deps);
	assert((await edit('<h2 style="x">Plan</h2><iframe src="//evil"></iframe>')).ok);
	assertEquals(s.events[0].description, "<h2>Plan</h2>");
	assert((await edit()).ok);
	assertEquals(s.events[0].description, null);
});

Deno.test("edit / delete: an entry on somebody else's schedule is a 403, and nothing is written", async () => {
	const s = store();
	s.events[0].schedule_id = THEIRS;
	const { deps, updates } = stack(s);
	const edit = await updateEntry({ eventId: ENTRY, ...fields(NOW + HOUR) }, HOST, deps);
	const del = await removeEntry({ eventId: ENTRY }, HOST, deps);
	assertEquals([edit.status, del.status], [403, 403]);
	assertEquals(updates.length, 0);
	assertEquals(s.events[0].title, "Dentist");
});

Deno.test("edit: an engagement's event is never the host's to edit here", async () => {
	const s = store();
	s.events[0].project_id = "9f9f9f9f-0000-4000-8000-000000000009";
	const { deps } = stack(s);
	assertEquals(
		(await updateEntry({ eventId: ENTRY, ...fields(NOW + HOUR) }, HOST, deps)).status,
		403,
	);
});

Deno.test("delete: soft — the row stays, cancelled and archived; a second delete is a 404", async () => {
	const s = store();
	const { deps } = stack(s);
	const res = await removeEntry({ eventId: ENTRY }, HOST, deps);
	assert(res.ok, res.message);
	assertEquals(s.events.length, 1);
	assertEquals(s.events[0].status, "cancelled");
	assertEquals(s.events[0].archived_at, new Date(NOW).toISOString());
	assertEquals((await removeEntry({ eventId: ENTRY }, HOST, deps)).status, 404);
	assertEquals(
		(await updateEntry({ eventId: ENTRY, ...fields(NOW + HOUR) }, HOST, deps)).status,
		404,
	);
});

Deno.test("edit: a derived entry's id (a due date) is a 403, never a database error", async () => {
	const { deps, updates } = stack(store());
	const res = await updateEntry({ eventId: "due-stg-abc", ...fields(NOW + HOUR) }, HOST, deps);
	assertEquals(res.status, 403);
	assertEquals(updates.length, 0);
});
// #endregion

// #region A team's or business's own calendar (Decision #725)
const TEAM_ID = "7e7e7e7e-0000-4000-8000-000000000007";
const TEAM_SCHEDULE = "5c4d7a10-0000-4000-8000-000000000007";
const TEAM = { kind: "team", handle: "northwind" } as const;
const MANAGES = "Only someone who manages this calendar can change it.";

/** The store with the team's schedule beside the host's own, and the entry moved onto it. */
function teamStore(): StubStore {
	const s = store();
	s.schedules.push({ id: TEAM_SCHEDULE, owner_type: "team", owner_id: TEAM_ID, timezone: "UTC" });
	s.events[0].schedule_id = TEAM_SCHEDULE;
	return s;
}

/** A stack whose doors answer as a member who does, or does not, hold `manage_calendar`. */
function teamStack(s: StubStore, manages: boolean) {
	return stack(s, manages ? TEAM_ID : "nobody", {
		open_entity_schedule: (args) =>
			manages && args.p_kind === "team" && args.p_handle === TEAM.handle
				? { data: TEAM_SCHEDULE }
				: { error: { code: "42501", message: "calendar: not yours to manage" } },
		fn_can_manage_schedule: (args) => ({ data: manages && args.p_schedule === TEAM_SCHEDULE }),
	});
}

Deno.test("owner: a manager's entry lands on the team's schedule, named by its handle", async () => {
	const s = teamStore();
	const { deps, calls } = teamStack(s, true);
	const res = await createEntries({ entries: [fields(NOW + HOUR)], owner: TEAM }, HOST, deps);
	assert(res.ok, res.message);
	assertEquals(s.events.at(-1)?.schedule_id, TEAM_SCHEDULE);
	assertEquals(s.events.at(-1)?.created_by, HOST.userId);
	assertEquals(calls.find((c) => c.name === "open_entity_schedule")?.args, {
		p_kind: "team",
		p_handle: "northwind",
	});
	// The caller's own schedule is never opened for it.
	assertEquals(calls.some((c) => c.name === "get_own_private_profile"), false);
});

Deno.test("owner: a member without manage_calendar is told who can, and nothing is written", async () => {
	const s = teamStore();
	const { deps } = teamStack(s, false);
	const res = await createEntries({ entries: [fields(NOW + HOUR)], owner: TEAM }, HOST, deps);
	assertEquals([res.status, res.message], [403, MANAGES]);
	assertEquals(s.events.length, 1);
});

Deno.test("owner: an entity's entry joins no routine, and nothing is asked of the database", async () => {
	const s = teamStore();
	const { deps, calls } = teamStack(s, true);
	const routineId = "abababab-0000-4000-8000-00000000000a";
	const res = await createEntries(
		{ entries: [fields(NOW + HOUR, { routineId })], owner: TEAM },
		HOST,
		deps,
	);
	assertEquals(res.status, 422);
	assert(res.errors?.routineId);
	assertEquals(calls.length, 0);
	assertEquals(ownerRefusal({ entries: [fields(NOW + HOUR, { routineId })] }), null);
});

Deno.test("entity: a manager edits and removes the team's entry, whoever made it", async () => {
	const s = teamStore();
	s.events[0].created_by = OTHER;
	const { deps } = teamStack(s, true);
	const edit = await updateEntry({ eventId: ENTRY, ...fields(NOW + HOUR, { title: "Retro" }) }, HOST, deps);
	assert(edit.ok, edit.message);
	assertEquals(s.events[0].title, "Retro");
	assert((await removeEntry({ eventId: ENTRY }, HOST, deps)).ok);
	assertEquals(s.events[0].archived_at, new Date(NOW).toISOString());
});

Deno.test("entity: a member who does not manage the calendar is told who can, and nothing is written", async () => {
	const s = teamStore();
	const { deps, updates } = teamStack(s, false);
	const edit = await updateEntry({ eventId: ENTRY, ...fields(NOW + HOUR) }, HOST, deps);
	const del = await removeEntry({ eventId: ENTRY }, HOST, deps);
	assertEquals([edit.status, del.status], [403, 403]);
	assertEquals([edit.message, del.message], [MANAGES, MANAGES]);
	assertEquals(updates.length, 0);
});

Deno.test("hostRefusal: an entity's row is judged on the seat; an engagement's never is", () => {
	const row: EntryRow = {
		id: ENTRY,
		schedule_id: TEAM_SCHEDULE,
		project_id: null,
		source_connection_id: null,
		archived_at: null,
	};
	assertEquals(hostRefusal(row, MINE, { manages: true }), null);
	assertEquals(hostRefusal(row, null, { manages: true }), null);
	assertEquals(hostRefusal(row, MINE, { manages: false })?.message, MANAGES);
	assertEquals(hostRefusal(row, MINE)?.message, "Only the entry’s host can change it.");
	const engagement = { ...row, project_id: "9f9f9f9f-0000-4000-8000-000000000009" };
	assertEquals(hostRefusal(engagement, MINE, { manages: true })?.status, 403);
	assertEquals(hostRefusal({ ...row, archived_at: "2026-10-01T00:00:00Z" }, MINE, { manages: true })?.status, 404);
});
// #endregion

// #region The RLS path
Deno.test("RLS: a write the policy refuses is a 403 with nothing written, whatever the app check said", async () => {
	// The actor's id is an unverified decode; here it claims the host while the token is somebody
	// else's, so the app-level check passes and the policy is what refuses.
	const s = store();
	const { deps } = stack(s, OTHER);
	const edit = await updateEntry({ eventId: ENTRY, ...fields(NOW + HOUR) }, HOST, deps);
	const del = await removeEntry({ eventId: ENTRY }, HOST, deps);
	const make = await createEntries({ entries: [fields(NOW + HOUR)] }, HOST, deps);
	assertEquals([edit.status, del.status, make.status], [403, 403, 403]);
	assertEquals(s.events.length, 1);
	assertEquals(s.events[0].title, "Dentist");
	assertEquals(s.events[0].archived_at, null);
});

const TEN_IN_APP = { minutes: 10, channel: "in_app" } as const;
const HOUR_EMAIL = { minutes: 60, channel: "email" } as const;

/** A stack whose `event_reminders` policy is `Own event reminders`, for the entries in `seats`. */
function reminderStack(s: StubStore, seats: readonly string[]) {
	const stub = stubSchedulingClient(s, {}, {
		event_reminders: (row) => row.user_id === HOST.userId && seats.includes(String(row.event_id)),
	});
	const reread: EntryDeps["reread"] = (ids) =>
		Promise.resolve(ids.map((id) => ({ id, title: "", kind: "general", start: 0, end: 0 })));
	return { deps: { db: stub.client, reread, now: NOW } satisfies EntryDeps };
}

Deno.test("reminders: any seat sets their own, even on an entry they could never edit", async () => {
	const s = store();
	s.events[0].schedule_id = THEIRS;
	const { deps } = reminderStack(s, [ENTRY]);
	const res = await setEntryReminders(
		{ eventId: ENTRY, reminders: [HOUR_EMAIL, TEN_IN_APP, HOUR_EMAIL] },
		HOST,
		deps,
	);
	assert(res.ok);
	assertEquals(s.event_reminders, [{
		event_id: ENTRY,
		user_id: HOST.userId,
		// Normalised on the way in: nearest first, no two alike.
		reminders: [TEN_IN_APP, HOUR_EMAIL],
	}]);
});

Deno.test("reminders: a second write replaces the first, and [] is kept as none", async () => {
	const s = store();
	const { deps } = reminderStack(s, [ENTRY]);
	await setEntryReminders({ eventId: ENTRY, reminders: [TEN_IN_APP] }, HOST, deps);
	await setEntryReminders({ eventId: ENTRY, reminders: [] }, HOST, deps);
	assertEquals(s.event_reminders.map((r) => r.reminders), [[]]);
});

Deno.test("reminders: null returns to the default without touching anyone else's", async () => {
	const s = store();
	s.event_reminders = [
		{ event_id: ENTRY, user_id: HOST.userId, reminders: [TEN_IN_APP] },
		{ event_id: ENTRY, user_id: OTHER, reminders: [HOUR_EMAIL] },
	];
	const { deps } = reminderStack(s, [ENTRY]);
	assert((await setEntryReminders({ eventId: ENTRY, reminders: null }, HOST, deps)).ok);
	assertEquals(s.event_reminders.map((r) => r.user_id), [OTHER]);
});

Deno.test("reminders: an entry not on the caller's calendar is a 403 with nothing written", async () => {
	const s = store();
	const { deps } = reminderStack(s, []);
	const res = await setEntryReminders({ eventId: ENTRY, reminders: [TEN_IN_APP] }, HOST, deps);
	assertEquals(res.status, 403);
	assertEquals(s.event_reminders, undefined);
});

Deno.test("reminders: what has no row, or alerts elsewhere, takes none", async () => {
	const { deps } = reminderStack(store(), [ENTRY]);
	const input = { reminders: [TEN_IN_APP] };
	// A stage's due date is derived: nothing to hang an alert on.
	assertEquals((await setEntryReminders({ ...input, eventId: "due-x" }, HOST, deps)).status, 409);

	for (const over of [{ source_connection_id: OTHER }, { source_session_event_id: OTHER }]) {
		const s = store();
		Object.assign(s.events[0], over);
		const stack = reminderStack(s, [ENTRY]);
		const res = await setEntryReminders({ ...input, eventId: ENTRY }, HOST, stack.deps);
		assertEquals(res.status, 409);
	}

	const gone = store();
	gone.events[0].archived_at = new Date(NOW).toISOString();
	const stack = reminderStack(gone, [ENTRY]);
	const res = await setEntryReminders({ ...input, eventId: ENTRY }, HOST, stack.deps);
	assertEquals(res.status, 404);
});

Deno.test("reminders: a create keeps its list on every entry of a series", async () => {
	const s = store();
	const stub = stubSchedulingClient(s, {}, rlsAs(s, HOST.userId));
	const deps: EntryDeps = {
		db: stub.client,
		reread: (ids) =>
			Promise.resolve(ids.map((id) => ({ id, title: "", kind: "general", start: 0, end: 0 }))),
		now: NOW,
	};
	const res = await createEntries(
		{ entries: [fields(NOW + HOUR), fields(NOW + 2 * HOUR)], reminders: [HOUR_EMAIL] },
		HOST,
		deps,
	);
	assert(res.ok);
	assertEquals(s.event_reminders.length, 2);
	assertEquals(s.event_reminders[0].reminders, [HOUR_EMAIL]);
});

Deno.test("reminders: a create that says nothing writes no row, so the default stands", async () => {
	const s = store();
	const { deps } = stack(s);
	assert((await createEntries({ entries: [fields(NOW + HOUR)] }, HOST, deps)).ok);
	assertEquals(s.event_reminders, undefined);
});

Deno.test("service: no session is a 401 before any database is asked", async () => {
	const anonymous: ReadActor = { userId: "", contextId: "", contextType: "personal" };
	const res = await ScheduleBackendService.createEntries(
		{ entries: [fields(NOW + HOUR)] },
		anonymous,
	);
	assertEquals(res.status, 401);
});
// #endregion
