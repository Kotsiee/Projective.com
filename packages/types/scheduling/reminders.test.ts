import { assert, assertEquals, assertFalse } from "@std/assert";
import { UserPreferencesUpdateSchema } from "../org/preferences.ts";
import {
	DEFAULT_CALENDAR_PREFS,
	DEFAULT_ENTRY_REMINDERS,
	entryClassOf,
	EntryRemindersSchema,
	nextReminder,
	normalizeReminders,
	REMINDER_CHANNEL_DELIVERIES,
	REMINDER_CHANNEL_LABEL,
	REMINDER_LEAD_MAX_MINUTES,
	REMINDER_LEADS,
	ReminderChannel,
	reminderLabel,
	reminderLeadLabel,
	REMINDERS_MAX,
	resolveCalendarPrefs,
	takesReminders,
} from "./reminders.ts";

const REPO = new URL("../../../", import.meta.url);
const read = (rel: string) => Deno.readTextFileSync(new URL(rel, REPO)).replace(/\r\n/g, "\n");
const FN_SQL = "supabase/migrations/00001510_functions_scheduling.sql";

Deno.test("entryClassOf — the row's shape decides, never its kind alone", () => {
	assertEquals(entryClassOf({ kind: "sync", start: 0, end: 60 }), "event");
	assertEquals(entryClassOf({ kind: "general", start: 0, end: 60 }), "event");
	assertEquals(entryClassOf({ kind: "general", start: 60, end: 60 }), "reminder");
	assertEquals(entryClassOf({ kind: "session", start: 60, end: 60 }), "reminder");
});

Deno.test("entryClassOf — a deadline is a Reminder even with a span a seed gave it", () => {
	assertEquals(entryClassOf({ kind: "deadline", start: 0, end: 60 }), "reminder");
});

Deno.test("reminderLeadLabel — says the largest whole unit, and the singular", () => {
	assertEquals(reminderLeadLabel(0), "At the time");
	assertEquals(reminderLeadLabel(1), "1 minute before");
	assertEquals(reminderLeadLabel(10), "10 minutes before");
	assertEquals(reminderLeadLabel(60), "1 hour before");
	assertEquals(reminderLeadLabel(90), "90 minutes before");
	assertEquals(reminderLeadLabel(2880), "2 days before");
	assertEquals(reminderLeadLabel(10_080), "1 week before");
	assertEquals(reminderLabel({ minutes: 60, channel: "email" }), "1 hour before · Email");
	assertEquals(
		reminderLabel({ minutes: 10, channel: "both" }),
		"10 minutes before · In-app & Email",
	);
});

Deno.test("REMINDER_CHANNEL_LABEL — every channel has its word, the dropdown's order", () => {
	assertEquals(REMINDER_CHANNEL_LABEL, {
		in_app: "In-app",
		email: "Email",
		both: "In-app & Email",
	});
	assertEquals(Object.keys(REMINDER_CHANNEL_LABEL), [...ReminderChannel.options]);
});

Deno.test("normalizeReminders — nearest first, one alert per lead, capped", () => {
	assertEquals(
		normalizeReminders([
			{ minutes: 60, channel: "email" },
			{ minutes: 10, channel: "in_app" },
			{ minutes: 60, channel: "email" },
			{ minutes: 10, channel: "email" },
		]),
		[
			{ minutes: 10, channel: "both" },
			{ minutes: 60, channel: "email" },
		],
	);
	const many = REMINDER_LEADS.map((minutes) => ({ minutes, channel: "email" as const }));
	assertEquals(normalizeReminders(many).length, REMINDERS_MAX);
});

Deno.test("normalizeReminders — a both absorbs either way at its lead, and stays as written", () => {
	assertEquals(normalizeReminders([{ minutes: 10, channel: "both" }]), [
		{ minutes: 10, channel: "both" },
	]);
	for (const other of ["in_app", "email", "both"] as const) {
		assertEquals(
			normalizeReminders([{ minutes: 10, channel: "both" }, { minutes: 10, channel: other }]),
			[{ minutes: 10, channel: "both" }],
			`both + ${other}`,
		);
		assertEquals(
			normalizeReminders([{ minutes: 10, channel: other }, { minutes: 10, channel: "both" }]),
			[{ minutes: 10, channel: "both" }],
			`${other} + both`,
		);
	}
	// One way alone at a lead is left as it is; the union is per lead, never across leads.
	assertEquals(
		normalizeReminders([
			{ minutes: 30, channel: "in_app" },
			{ minutes: 5, channel: "both" },
			{ minutes: 15, channel: "email" },
		]),
		[
			{ minutes: 5, channel: "both" },
			{ minutes: 15, channel: "email" },
			{ minutes: 30, channel: "in_app" },
		],
	);
	// Merging first, so two ways at one lead take one of the five places, not two.
	const crowded = [5, 10, 15, 30, 60].flatMap((minutes) => [
		{ minutes, channel: "in_app" as const },
		{ minutes, channel: "email" as const },
	]);
	assertEquals(
		normalizeReminders(crowded),
		[5, 10, 15, 30, 60].map((minutes) => ({ minutes, channel: "both" as const })),
	);
});

Deno.test("REMINDER_CHANNEL_DELIVERIES — a both is the two ways, each other channel itself", () => {
	assertEquals(REMINDER_CHANNEL_DELIVERIES, {
		in_app: ["in_app"],
		email: ["email"],
		both: ["in_app", "email"],
	});
});

Deno.test("nextReminder — the nearest in-app lead not in use, skipping at-the-time", () => {
	assertEquals(nextReminder([]), { minutes: 5, channel: "in_app" });
	assertEquals(nextReminder([{ minutes: 5, channel: "in_app" }]), {
		minutes: 10,
		channel: "in_app",
	});
	// An email at a lead takes it too: one alert per lead, so a new row there would only merge into it.
	assertEquals(nextReminder([{ minutes: 5, channel: "email" }]), {
		minutes: 10,
		channel: "in_app",
	});
	const all = REMINDER_LEADS.map((minutes) => ({ minutes, channel: "in_app" as const }));
	assertEquals(nextReminder(all), null);
});

Deno.test("nextReminder — a both uses its lead for in-app", () => {
	assertEquals(nextReminder([{ minutes: 5, channel: "both" }]), {
		minutes: 10,
		channel: "in_app",
	});
	const all = REMINDER_LEADS.map((minutes) => ({ minutes, channel: "both" as const }));
	assertEquals(nextReminder(all), null);
});

Deno.test("EntryRemindersSchema — refuses what the producer would drop", () => {
	assert(EntryRemindersSchema.safeParse([]).success);
	assert(EntryRemindersSchema.safeParse([{ minutes: 0, channel: "email" }]).success);
	assert(EntryRemindersSchema.safeParse([{ minutes: 10, channel: "both" }]).success);
	assertFalse(EntryRemindersSchema.safeParse([{ minutes: 10, channel: "BOTH" }]).success);
	assertFalse(
		EntryRemindersSchema.safeParse([{ minutes: REMINDER_LEAD_MAX_MINUTES + 1, channel: "email" }])
			.success,
	);
	assertFalse(EntryRemindersSchema.safeParse([{ minutes: -1, channel: "email" }]).success);
	assertFalse(EntryRemindersSchema.safeParse([{ minutes: 10, channel: "sms" }]).success);
	assertFalse(
		EntryRemindersSchema.safeParse(
			Array.from({ length: REMINDERS_MAX + 1 }, () => ({ minutes: 10, channel: "email" })),
		).success,
	);
});

Deno.test("takesReminders — provider rows, sittings, and nobody's time take none", () => {
	const row = {
		kind: "sync",
		status: "confirmed",
		source_connection_id: null,
		source_session_event_id: null,
		archived_at: null,
	};
	assert(takesReminders(row));
	assert(takesReminders({ ...row, kind: "general", status: null }));
	assertFalse(takesReminders({ ...row, source_connection_id: "c" }));
	assertFalse(takesReminders({ ...row, source_session_event_id: "s" }));
	assertFalse(takesReminders({ ...row, status: "cancelled" }));
	assertFalse(takesReminders({ ...row, archived_at: "2026-11-05T00:00:00Z" }));
	for (const kind of ["availability", "busy", "holiday"]) {
		assertFalse(takesReminders({ ...row, kind }));
	}
});

Deno.test("resolveCalendarPrefs — field by field, never throws", () => {
	assertEquals(resolveCalendarPrefs(null), DEFAULT_CALENDAR_PREFS);
	assertEquals(resolveCalendarPrefs({}), DEFAULT_CALENDAR_PREFS);
	assertEquals(resolveCalendarPrefs({ calendar_inspect_mode: "drawer" }).inspectMode, "panel");
	assertEquals(resolveCalendarPrefs({ calendar_inspect_mode: "popover" }).inspectMode, "popover");
	// `[]` is the person's own answer, not a missing one.
	assertEquals(resolveCalendarPrefs({ calendar_reminders: [] }).reminders, []);
	assertEquals(
		resolveCalendarPrefs({ calendar_reminders: [{ minutes: "ten" }] }).reminders,
		[...DEFAULT_ENTRY_REMINDERS],
	);
});

Deno.test("ui_settings — the calendar keys are accepted, an unknown value is not", () => {
	const accepts = (uiSettings: unknown) =>
		UserPreferencesUpdateSchema.safeParse({ uiSettings }).success;
	assert(accepts({ calendar_inspect_mode: "popover" }));
	assert(accepts({ calendar_reminders: [{ minutes: 60, channel: "email" }] }));
	assert(accepts({ calendar_reminders: [{ minutes: 10, channel: "both" }] }));
	assertFalse(accepts({ calendar_inspect_mode: "drawer" }));
	assertFalse(accepts({ calendar_reminders: [{ minutes: 60, channel: "sms" }] }));
});

/** The body of one `CREATE OR REPLACE FUNCTION <name>(` … `$$;` block. */
function functionBody(name: string): string {
	const sql = read(FN_SQL);
	const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
	assert(start >= 0, `${name} is no longer defined in ${FN_SQL}`);
	return sql.slice(start, sql.indexOf("\n$$;", start));
}

Deno.test("contract — the producer's default is the one a surface shows", () => {
	assert(
		functionBody("scheduling.fn_event_alerts").includes(
			`'${JSON.stringify(DEFAULT_ENTRY_REMINDERS)}'::jsonb`,
		),
	);
});

Deno.test("contract — the producer keeps the schema's caps and channels", () => {
	const rows = functionBody("scheduling.fn_reminder_rows");
	const sqlList = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");
	assert(rows.includes(`m <= ${REMINDER_LEAD_MAX_MINUTES}`));
	assert(rows.includes(`LIMIT ${REMINDERS_MAX}`));
	assert(rows.includes(`IN (${sqlList(ReminderChannel.options)})`), "a channel left the SQL list");
});

Deno.test("contract — the producer expands a both as REMINDER_CHANNEL_DELIVERIES does", () => {
	const rows = functionBody("scheduling.fn_reminder_rows");
	assert(
		rows.includes(
			`WHEN 'both' THEN ARRAY['${REMINDER_CHANNEL_DELIVERIES.both.join("', '")}'] ELSE ARRAY[a.c]`,
		),
		"fn_reminder_rows no longer expands a both into the deliveries the schema names",
	);
	// Every other channel is its own one delivery, which is what `ELSE ARRAY[a.c]` passes through.
	for (const channel of ReminderChannel.options.filter((c) => c !== "both")) {
		assertEquals(REMINDER_CHANNEL_DELIVERIES[channel], [channel]);
	}
	// The cap is taken before the expansion, so it counts alerts as the person set them.
	assert(rows.indexOf(`LIMIT ${REMINDERS_MAX}`) < rows.indexOf("WHEN 'both' THEN"));
});

Deno.test("contract — the database's eligibility is takesReminders", () => {
	const fn = functionBody("scheduling.fn_event_takes_reminders");
	for (const column of ["source_connection_id", "source_session_event_id", "archived_at"]) {
		assert(fn.includes(`e.${column} IS NULL`), `${column} left the SQL rule`);
	}
	for (const kind of ["availability", "busy", "holiday"]) assert(fn.includes(`'${kind}'`));
});
