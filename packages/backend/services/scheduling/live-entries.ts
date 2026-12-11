import type { SupabaseClient } from "supabaseClient";
import type {
	AvailabilityBehavior,
	CalendarEvent,
	CreateEntriesInput,
	EntryEditScope,
	EntryFields,
	EntryOwner,
	EntryReminder,
	EntryRoom,
	IsoDate,
	ReminderEligibilityRow,
	RemoveEntryInput,
	SeriesPlan,
	SeriesRefusal,
	SeriesSlot,
	SeriesSpan,
	SeriesState,
	SetEntryRemindersInput,
	UpdateEntryInput,
} from "@projective/types/scheduling";
import {
	checkMeetingLink,
	type LiveStreamRef,
	normalizeReminders,
	planDetach,
	planFirstCadence,
	planSeriesEdit,
	takesReminders,
	uuid,
} from "@projective/types/scheduling";
import { hasRichTextProse, sanitizeRichText } from "@projective/types/richtext";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import type { ReadActor } from "../read-actor.ts";
import { screenSurface, surfacePorts } from "../messaging/surface-screen.ts";
import type { LiveStreamVerdict } from "./live-stream-check.ts";

/**
 * live-entries — a host creating, editing and removing their OWN `/calendar` entries (Decision #328
 * (a)).
 *
 * Unlike the coordination writes, every write here runs AS THE CALLER, through their JWT, under the
 * `Manage scheduling events` policy: an entry on one's own schedule with no engagement behind it has
 * no negotiation to protect, so RLS is the whole gate and the service role is never needed. The
 * checks below are the readable half of that gate — a `403` that says why — and a write RLS still
 * refuses (the actor's id is an unverified decode, `read-actor.ts`) affects no row and is answered
 * the same `403`.
 *
 * **A series is written as one.** A batch whose first entry carries a rule becomes a master and its
 * occurrences in ONE insert, so it lands whole or not at all, and the ids are minted here because each
 * occurrence has to name a master that does not exist yet. An edit to an entry in a series reaches as
 * far as its `scope` says (Decision #712): the whole series, its rule included, or that occurrence
 * alone, which leaves the series. The planner in `@projective/types` (`series-edit.ts`) works out what
 * that does to the rows, and `scheduling.write_series` writes it in one transaction, so a series is
 * never left half moved. A standalone entry takes its first cadence the same way. An entry's routine and
 * behaviour move with its whole series through `scheduling.organise_event`, so they are not among
 * {@link columns}.
 *
 * **Time.** A create, an edit or a removal may touch an entry whatever its time: a new entry may start in
 * the past, which the composer warns about rather than refuses (Decision #403). **Removal is soft**: the row
 * is `cancelled` (which releases the time from free/busy and the booking gate) and `archived_at`
 * (which takes it off every reader), never deleted. A rostered entry can do neither through a client
 * role — `trg_guard_rostered_event` refuses it `55000`, answered as a `409` — except that removing
 * a host's own entry first withdraws its invitations (`scheduling.withdraw_invitation`).
 *
 * **A team's or business's own entries** (Decision #725) are written the same way, as the caller, on
 * the entity's schedule: a create naming an `owner` opens it through `scheduling.open_entity_schedule`
 * (a member holding `manage_calendar`, nobody else), and an edit or removal of a row on it is the
 * caller's when `scheduling.fn_can_manage_schedule` says so. Its active members read those rows, and
 * nobody else does. A routine is a person's own, so an owner's create joins none.
 *
 * **A room is opt-in, and a pasted link is vetted before anything is written** (Decision #700): it must
 * be a meeting room on an allowed platform (`checkMeetingLink`), or a YouTube or Twitch stream that is
 * live or scheduled ({@link EntryDeps.verifyStream}). A room on a provider is minted as the save ends
 * ({@link EntryRooms}), so the answer already carries its link.
 */

// #region Plumbing
/** What every write here needs: the caller's own client, the agenda's re-read and the clock. */
export interface EntryDeps {
	/** The CALLER's client — never the service role. */
	db: SupabaseClient;
	/** The written entries as the caller's agenda draws them (`readEntries`). */
	reread: (ids: readonly string[]) => Promise<CalendarEvent[]>;
	now: number;
	/** Room work the caller's own client cannot do. Left out, a queued room waits for the sweep. */
	rooms?: EntryRooms;
	/** Whether a pasted stream is live or scheduled. Left out, a stream link is refused. */
	verifyStream?: (stream: LiveStreamRef) => Promise<LiveStreamVerdict>;
}

/** The room doors behind the service role (`RoomBackendService`), injected so tests need none. */
export interface EntryRooms {
	/**
	 * Under `DENO_ENV=development` only: queue a room on a provider the host has no account on, in
	 * place of `set_entry_room`, which would leave none (Decision #700).
	 */
	queueDev?: (ids: readonly string[], hostId: string, provider: string) => Promise<void>;
	/** Mint the rooms a save just queued. Never throws. */
	mint: (ids: readonly string[]) => Promise<void>;
}

type Caller = ReadActor & { accessToken: string };

/** The row a host write is judged on. */
export interface EntryRow {
	id: string;
	schedule_id: string | null;
	project_id: string | null;
	source_connection_id: string | null;
	archived_at: string | null;
}

/**
 * The caller's seat on the team's or business's schedule a row is on (Decision #725): they are one of
 * its active members, and `manages` says whether they hold `manage_calendar` on it.
 */
export interface EntitySeat {
	manages: boolean;
}

const GONE = "That entry is no longer on your calendar.";
const NOT_HOST = "Only the entry’s host can change it.";
const CONNECTED = "This came from your connected calendar, so change it there.";
const BACKWARDS = "An entry can’t end before it starts.";
const NO_ALERTS = "This entry’s reminders are set where it comes from.";
const NOT_ON_IT = "You can set reminders only on entries you’re part of.";
const NO_ROUTINE = "That routine is no longer on your calendar.";
const NO_STREAM_CHECK = "We couldn't check that stream just now. Try again in a moment.";
const NO_ROOM = "This entry has no generated link to replace.";
const ROOM_ENDED = "This entry has ended, so its link can’t be replaced.";
const HAS_GUESTS = "People are invited to this entry, so it can’t repeat yet.";
const NOT_MANAGER = "Only someone who manages this calendar can change it.";
const OWNER_ROUTINE = "Routines are on your own calendar, so this entry can’t join one.";

/** The providers a room is minted on. Any other room is a link its host pasted. */
const MINTED = new Set(["google", "zoom", "microsoft_teams"]);

export function sched(db: SupabaseClient): SupabaseClient {
	return db.schema("scheduling") as unknown as SupabaseClient;
}

/**
 * The columns an entry's own fields write. The agenda is HTML its attendees will render, so it is
 * stored only as {@link sanitizeRichText} rebuilt it, and an agenda with no prose is no agenda.
 */
function columns(f: EntryFields): Record<string, unknown> {
	const agenda = sanitizeRichText(f.description ?? "");
	return {
		title: f.title,
		kind: f.kind,
		starts_at: new Date(f.start).toISOString(),
		ends_at: new Date(f.end).toISOString(),
		all_day: f.allDay ?? false,
		location: f.location?.trim() || null,
		description: hasRichTextProse(agenda) ? agenda : null,
		...(f.externalSync === undefined ? {} : { external_sync: f.externalSync }),
		...(f.accent === undefined ? {} : { accent: f.accent }),
	};
}

/** A refused database write, as a result. */
export function writeRefusal(error: { code?: string; message?: string }): ServiceResult<never> {
	if (error.code === "55000") {
		const said = (error.message ?? "").replace(/^event:\s*/, "");
		return fail(409, { message: said ? said[0].toUpperCase() + said.slice(1) + "." : GONE });
	}
	if (error.code === "42501") return fail(403, { message: NOT_HOST });
	// fk_event_routine: the one foreign key a request can name, and only by racing an archive.
	if (error.code === "23503") return fail(409, { message: NO_ROUTINE });
	console.error("[scheduling:entries] write failed", error.code, error.message);
	return fail(503, { message: "Your calendar could not be saved just now. Please try again." });
}

/**
 * Set these entries' room (Decision #383 (f)), then mint a provider's room at once (Decision #700). The
 * entry is already saved, so a refused room is logged and the re-read tells the truth, rather than the
 * entry being reported as lost.
 */
async function setRoom(
	deps: EntryDeps,
	hostId: string,
	ids: readonly string[],
	room: EntryRoom | null | undefined,
): Promise<void> {
	if (room === undefined) return;
	const minted = room !== null && !room.link && MINTED.has(room.provider);
	try {
		if (minted && deps.rooms?.queueDev) {
			await deps.rooms.queueDev(ids, hostId, room.provider);
		} else {
			const { error } = await sched(deps.db).rpc("set_entry_room", {
				p_events: ids,
				p_provider: room?.provider ?? null,
				p_link: room?.link ?? null,
				p_passcode: room?.passcode ?? null,
			});
			if (error) {
				console.error("[scheduling:entries] room not set", error.code, error.message);
				return;
			}
		}
		if (minted) await deps.rooms?.mint(ids);
	} catch (err) {
		console.error("[scheduling:entries] room not set", err instanceof Error ? err.message : err);
	}
}

/** A refused room link, answered on the room's field. */
function roomRefusal(message: string): ServiceResult<never> {
	return fail(422, { message, errors: { room: message } });
}

/**
 * The room as it is to be written, or why it cannot be (Decision #700). A pasted link is rewritten as
 * the validator read it, and named by its platform's provider so a pasted Meet link reads as Meet. A
 * stream is asked whether it is on, unless `unchanged` says the entry already holds this very link.
 */
export async function vetRoom(
	room: EntryRoom | null | undefined,
	deps: Pick<EntryDeps, "verifyStream">,
	unchanged = false,
): Promise<{ room: EntryRoom | null | undefined } | { refused: ServiceResult<never> }> {
	if (!room?.link || unchanged) return { room };
	const check = checkMeetingLink(room.link);
	if (!check.ok) return { refused: roomRefusal(check.message) };
	if (check.stream) {
		const live = deps.verifyStream
			? await deps.verifyStream(check.stream)
			: { ok: false as const, message: NO_STREAM_CHECK };
		if (!live.ok) return { refused: roomRefusal(live.message) };
	}
	return { room: { ...room, provider: check.provider, link: check.url } };
}

/** The link the host pasted on this entry now, read through the door that guards it. */
async function currentLink(db: SupabaseClient, eventId: string): Promise<string | null> {
	const { data, error } = await sched(db).rpc("get_event_rooms", { p_event_ids: [eventId] });
	if (error) throw new Error(`scheduling.get_event_rooms failed: ${error.message}`);
	return ((data ?? []) as { meeting_url: string | null }[])[0]?.meeting_url ?? null;
}

/**
 * Store the caller's own alerts on these entries, as RLS lets them. One row per person per entry, so
 * another person's alerts are not this write's to touch, and the `[]` that means none is kept.
 */
function writeOwnReminders(
	db: SupabaseClient,
	userId: string,
	ids: readonly string[],
	reminders: readonly EntryReminder[],
): PromiseLike<{ error: { code?: string; message?: string } | null }> {
	const list = normalizeReminders(reminders);
	return sched(db).from("event_reminders").upsert(
		ids.map((id) => ({ event_id: id, user_id: userId, reminders: list })),
		{ onConflict: "event_id,user_id" },
	);
}

/** The caller's own (user-owned) schedule id, or `null` before their first entry. */
async function ownSchedule(db: SupabaseClient, userId: string): Promise<string | null> {
	const { data, error } = await sched(db).from("schedules").select("id")
		.eq("owner_type", "user").eq("owner_id", userId).maybeSingle();
	if (error) throw new Error(`scheduling.schedules read failed: ${error.message}`);
	return (data as { id: string } | null)?.id ?? null;
}

/**
 * The caller's schedule, opened on their first entry: unpublished, and in their profile's zone —
 * the column default would otherwise become the zone their whole agenda is drawn in. Clients hold no
 * grant on the zone column, so it comes through the door, and an unread zone refuses rather than
 * fixing the default on the schedule for good.
 */
export async function openSchedule(db: SupabaseClient, userId: string): Promise<string> {
	const existing = await ownSchedule(db, userId);
	if (existing) return existing;
	const profile = await db.schema("org").rpc("get_own_private_profile");
	if (profile.error) {
		throw new Error(`org.get_own_private_profile failed: ${profile.error.message}`);
	}
	const tz = (profile.data as { timezone: string | null }[] | null)?.[0]?.timezone?.trim();
	const { data, error } = await sched(db).from("schedules")
		.insert({ owner_type: "user", owner_id: userId, ...(tz ? { timezone: tz } : {}) })
		.select("id").single();
	if (!error) return (data as { id: string }).id;
	// Two first entries at once: the other one opened it.
	const raced = error.code === "23505" ? await ownSchedule(db, userId) : null;
	if (raced) return raced;
	throw new Error(`scheduling.schedules insert failed: ${error.message}`);
}

/**
 * A team's or business's schedule, by the handle its calendar's URL names (Decision #725), opened on
 * its first entry by `scheduling.open_entity_schedule`: unpublished, in the business's zone or the
 * caller's. The door answers only a member holding `manage_calendar`, and refuses a handle that names
 * nothing in the same words, so neither is told apart here.
 */
export async function openEntitySchedule(
	db: SupabaseClient,
	owner: EntryOwner,
): Promise<{ id: string } | { refused: ServiceResult<never> }> {
	const { data, error } = await sched(db).rpc("open_entity_schedule", {
		p_kind: owner.kind,
		p_handle: owner.handle,
	});
	if (error?.code === "42501") return { refused: fail(403, { message: NOT_MANAGER }) };
	if (error) throw new Error(`scheduling.open_entity_schedule failed: ${error.message}`);
	if (typeof data !== "string") throw new Error("scheduling.open_entity_schedule opened nothing");
	return { id: data };
}

/**
 * The reader's seat on a team's or business's schedule a row is on, as {@link hostRefusal} judges it,
 * or `null` when the schedule is anybody else's. Only its active members read the schedule row, so an
 * outsider gets `null` and the plain `403` they would get anyway.
 */
async function entitySeat(db: SupabaseClient, scheduleId: string): Promise<EntitySeat | null> {
	const [schedule, manages] = await Promise.all([
		sched(db).from("schedules").select("owner_type").eq("id", scheduleId).maybeSingle(),
		sched(db).rpc("fn_can_manage_schedule", { p_schedule: scheduleId }),
	]);
	if (schedule.error) throw new Error(`scheduling.schedules read failed: ${schedule.error.message}`);
	if (manages.error) {
		throw new Error(`scheduling.fn_can_manage_schedule failed: ${manages.error.message}`);
	}
	const kind = (schedule.data as { owner_type: string } | null)?.owner_type;
	return kind === "team" || kind === "business" ? { manages: manages.data === true } : null;
}
// #endregion

// #region Organising
/**
 * What `scheduling.organise_event` is to change, or `null` for nothing: the door reads a key left out
 * as "leave it", and `routine_id: null` as "take it out".
 */
export function organiseChanges(
	routineId: string | null | undefined,
	behavior: AvailabilityBehavior | undefined,
): Record<string, unknown> | null {
	if (routineId === undefined && behavior === undefined) return null;
	return {
		...(routineId === undefined ? {} : { routine_id: routineId }),
		...(behavior === undefined ? {} : { availability_behavior: behavior }),
	};
}

/** Organise an entry and its series, answering the rows that changed. */
export function organise(
	db: SupabaseClient,
	eventId: string,
	changes: Record<string, unknown>,
): PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }> {
	return sched(db).rpc("organise_event", { p_event: eventId, p_changes: changes });
}
// #endregion

// #region The rules (pure)
/** Why these fields cannot be written, or `null`. */
export function fieldsRefusal(fields: EntryFields): ServiceResult<never> | null {
	return fields.end < fields.start
		? fail(422, { message: BACKWARDS, errors: { end: BACKWARDS } })
		: null;
}

/**
 * Whether the caller hosts this entry: it is on THEIR schedule, or on a team's or business's they
 * manage (`entity`, Decision #725), and belongs to no engagement (a project's events move only through
 * their negotiation). An archived or unreadable row is a `404`; a readable one that is not theirs — a
 * seat on someone's entry — is a `403`, and so is a team's entry to a member who does not manage its
 * calendar, in words that say so.
 */
export function hostRefusal(
	row: EntryRow | null,
	ownScheduleId: string | null,
	entity: EntitySeat | null = null,
): ServiceResult<never> | null {
	if (!row || row.archived_at) return fail(404, { message: GONE });
	if (row.project_id) return fail(403, { message: NOT_HOST });
	if (!ownScheduleId || row.schedule_id !== ownScheduleId) {
		if (!entity) return fail(403, { message: NOT_HOST });
		if (!entity.manages) return fail(403, { message: NOT_MANAGER });
	}
	// A write here would be overwritten by the next sync, and it would copy what the owner alone reads
	// into `title`, which is not theirs alone.
	if (row.source_connection_id) return fail(403, { message: CONNECTED });
	return null;
}
// #endregion

// #region Editing a series
/** One row of a series, as it is read for an edit. */
interface SeriesRow {
	id: string;
	starts_at: string;
	archived_at: string | null;
}

/** The entry an edit names: its own start, the series it is in, and the zone a series is counted in. */
interface EditTarget {
	start: number;
	/** `null` while the entry stands alone. */
	state: SeriesState | null;
	tz: string;
}

/**
 * Read the entry an edit names as the planner needs it: its start, its series (the master, the
 * master's gaps, and every occurrence, live or taken off) and its schedule's zone, the one a series'
 * days and gaps are counted in. `null` when the entry cannot be read.
 */
async function readTarget(db: SupabaseClient, eventId: string): Promise<EditTarget | null> {
	const { data, error } = await sched(db).from("events")
		.select("schedule_id, starts_at, recurrence_rule, recurrence_parent_id").eq("id", eventId)
		.maybeSingle();
	if (error) throw new Error(`scheduling.events read failed: ${error.message}`);
	const row = data as {
		schedule_id: string;
		starts_at: string;
		recurrence_rule: string | null;
		recurrence_parent_id: string | null;
	} | null;
	if (!row) return null;
	const anchorId = row.recurrence_parent_id ?? (row.recurrence_rule ? eventId : null);
	const [zone, anchor, children] = await Promise.all([
		sched(db).from("schedules").select("timezone").eq("id", row.schedule_id).maybeSingle(),
		anchorId
			? sched(db).from("events")
				.select("id, starts_at, archived_at, recurrence_rule, recurrence_exdates")
				.eq("id", anchorId).maybeSingle()
			: null,
		anchorId
			? sched(db).from("events").select("id, starts_at, archived_at")
				.eq("recurrence_parent_id", anchorId)
			: null,
	]);
	for (const read of [zone, anchor, children]) {
		if (read?.error) throw new Error(`scheduling series read failed: ${read.error.message}`);
	}
	const tz = (zone.data as { timezone: string | null } | null)?.timezone || "UTC";
	const start = Date.parse(row.starts_at);
	const master = anchor?.data as
		| (SeriesRow & { recurrence_rule: string | null; recurrence_exdates: IsoDate[] | null })
		| null
		| undefined;
	if (!anchorId || !master?.recurrence_rule) return { start, state: null, tz };
	const rows = (children?.data ?? []) as SeriesRow[];
	const ref = (r: SeriesRow) => ({ id: r.id, start: Date.parse(r.starts_at) });
	return {
		start,
		tz,
		state: {
			anchorId,
			anchorStart: Date.parse(master.starts_at),
			anchorArchived: !!master.archived_at,
			rule: master.recurrence_rule,
			exdates: master.recurrence_exdates ?? [],
			live: [master, ...rows].filter((r) => !r.archived_at).map(ref),
			gaps: rows.filter((r) => r.archived_at).map(ref),
		},
	};
}

/**
 * What an edit under `scope` writes, or `null` for a plain edit of the one row: an entry that stands
 * alone is edited as itself unless the series scope gives it a rule, its first cadence.
 */
export function planEdit(
	target: EditTarget,
	eventId: string,
	fields: EntryFields,
	scope: EntryEditScope,
	rule: string | null | undefined,
): SeriesPlan | SeriesRefusal | null {
	const allDay = fields.allDay ?? false;
	const edit = { id: eventId, was: target.start, start: fields.start, end: fields.end, allDay };
	if (!target.state) {
		return scope === "series" && rule
			? planFirstCadence(
				{ id: eventId, start: fields.start, end: fields.end },
				rule,
				target.tz,
				allDay,
			)
			: null;
	}
	return scope === "occurrence"
		? planDetach(target.state, edit, target.tz)
		: planSeriesEdit(target.state, { ...edit, rule }, target.tz);
}

/** A plan as `scheduling.write_series` reads it, with the fields every row it writes takes. */
function wirePlan(plan: SeriesPlan, fields: EntryFields): Record<string, unknown> {
	const { starts_at: _start, ends_at: _end, ...shared } = columns(fields);
	const span = (s: SeriesSpan) => ({
		starts_at: new Date(s.start).toISOString(),
		ends_at: new Date(s.end).toISOString(),
	});
	const slot = (s: SeriesSlot) => ({ id: s.id, ...span(s) });
	const head = { mode: plan.mode, anchor: plan.anchorId, fields: shared };
	switch (plan.mode) {
		case "series":
			return {
				...head,
				rule: plan.rule,
				exdates: plan.exdates,
				keep: plan.keep.map(slot),
				archive: plan.archive,
				unlink: plan.unlink,
				insert: plan.insert.map(span),
			};
		case "stop":
			return { ...head, keep: [slot(plan.keep)], archive: plan.archive, unlink: plan.unlink };
		case "detach":
			return { ...head, exdates: plan.exdates, keep: [slot(plan.keep)] };
	}
}

/** Whether anybody but the host is invited to this entry. */
async function hasGuests(db: SupabaseClient, eventId: string): Promise<boolean> {
	const { data, error } = await sched(db).from("event_attendees").select("id")
		.eq("event_id", eventId).neq("role", "host").is("archived_at", null).limit(1);
	if (error) throw new Error(`scheduling.event_attendees read failed: ${error.message}`);
	return (data ?? []).length > 0;
}

/**
 * The room an entry holds, as a new occurrence of its series takes it: a room minted on a provider is
 * minted afresh for the new row, and a pasted link is copied as it stands. `null` for no room.
 */
async function heldRoom(db: SupabaseClient, eventId: string): Promise<EntryRoom | null> {
	const [row, rooms] = await Promise.all([
		sched(db).from("events").select("meeting_provider, meeting_pending").eq("id", eventId)
			.maybeSingle(),
		sched(db).rpc("get_event_rooms", { p_event_ids: [eventId] }),
	]);
	if (row.error) throw new Error(`scheduling.events read failed: ${row.error.message}`);
	if (rooms.error) throw new Error(`scheduling.get_event_rooms failed: ${rooms.error.message}`);
	const own = row.data as { meeting_provider: string | null; meeting_pending: boolean } | null;
	if (!own?.meeting_provider) return null;
	const held = ((rooms.data ?? []) as {
		meeting_url: string | null;
		meeting_passcode: string | null;
		room_slug: string | null;
	}[])[0];
	const provider = own.meeting_provider as EntryRoom["provider"];
	return own.meeting_pending || held?.room_slug || !held?.meeting_url
		? { provider, link: null, passcode: null }
		: { provider, link: held.meeting_url, passcode: held.meeting_passcode };
}

/** The caller's own alerts on `eventId`, or `null` while it follows their default. */
async function ownReminders(
	db: SupabaseClient,
	userId: string,
	eventId: string,
): Promise<EntryReminder[] | null> {
	const { data, error } = await sched(db).from("event_reminders").select("reminders")
		.eq("event_id", eventId).eq("user_id", userId).maybeSingle();
	if (error) throw new Error(`scheduling.event_reminders read failed: ${error.message}`);
	return (data as { reminders: EntryReminder[] } | null)?.reminders ?? null;
}

/**
 * Set the caller's own alerts on every row an edit reached: the list the edit names, `null` for their
 * default, or, when it names none, the edited entry's own on the rows it laid down new. The entries are
 * already saved, so a refusal is logged and the re-read tells the truth.
 */
async function alertsFor(
	db: SupabaseClient,
	userId: string,
	eventId: string,
	reached: readonly string[],
	laid: readonly string[],
	reminders: EntryReminder[] | null | undefined,
): Promise<void> {
	let refused: { code?: string; message?: string } | null = null;
	if (reminders === null) {
		({ error: refused } = await sched(db).from("event_reminders").delete()
			.eq("user_id", userId).in("event_id", [...reached]));
	} else if (reminders) {
		({ error: refused } = await writeOwnReminders(db, userId, reached, reminders));
	} else if (laid.length) {
		const own = await ownReminders(db, userId, eventId);
		if (own) ({ error: refused } = await writeOwnReminders(db, userId, laid, own));
	}
	if (refused) console.error("[scheduling:entries] alerts not set", refused.code, refused.message);
}
// #endregion

// #region Doors
/**
 * The entry `eventId` names, judged for a host write as the caller. An id that is not a persisted
 * entry's — a stage or ticket due date (`due-…`, `ticket-…`), a call (`call-…`) — names something
 * derived from elsewhere, which nobody changes from here.
 */
async function judge(
	db: SupabaseClient,
	actor: Caller,
	eventId: string,
): Promise<ServiceResult<never> | null> {
	if (!uuid.safeParse(eventId).success) return fail(403, { message: NOT_HOST });
	const [row, own] = await Promise.all([
		sched(db).from("events").select(
			"id, schedule_id, project_id, source_connection_id, archived_at",
		)
			.eq("id", eventId).maybeSingle(),
		ownSchedule(db, actor.userId),
	]);
	if (row.error) throw new Error(`scheduling.events read failed: ${row.error.message}`);
	const entry = row.data as EntryRow | null;
	// Only a live row off the caller's own schedule, with no engagement behind it, can be an entity's.
	const elsewhere = !!entry?.schedule_id && !entry.archived_at && !entry.project_id &&
		entry.schedule_id !== own;
	const entity = elsewhere ? await entitySeat(db, entry.schedule_id as string) : null;
	return hostRefusal(entry, own, entity);
}

/** Why this create cannot be written for its `owner`, or `null` (Decision #725). */
export function ownerRefusal(input: CreateEntriesInput): ServiceResult<never> | null {
	return input.owner && input.entries.some((f) => f.routineId)
		? fail(422, { message: OWNER_ROUTINE, errors: { routineId: OWNER_ROUTINE } })
		: null;
}

/**
 * Create entries on the caller's own schedule, or with an `owner` on that team's or business's
 * (Decision #725) — one, or every day of a daily series in ONE insert, so a series is written whole or
 * not at all — and answer with them as the agenda draws them. A new entry belongs to no engagement and
 * nobody is seated on it yet, so no counterparty reads its words and there is nothing for Tier 1 to
 * refuse; Tier 2 masks them once someone is seated (`comms.tg_event_seat_mask_entry`).
 */
export async function createEntries(
	input: CreateEntriesInput,
	actor: Caller,
	deps: EntryDeps,
): Promise<ServiceResult<{ events: CalendarEvent[] }>> {
	for (const fields of input.entries) {
		const refused = fieldsRefusal(fields);
		if (refused) return refused;
	}
	const misplaced = ownerRefusal(input);
	if (misplaced) return misplaced;
	const vetted = await vetRoom(input.room, deps);
	if ("refused" in vetted) return vetted.refused;
	let scheduleId: string;
	if (input.owner) {
		const opened = await openEntitySchedule(deps.db, input.owner);
		if ("refused" in opened) return opened.refused;
		scheduleId = opened.id;
	} else {
		scheduleId = await openSchedule(deps.db, actor.userId);
	}
	const rule = input.entries[0].recurrenceRule ?? null;
	const masterId = crypto.randomUUID();
	// Every row carries every key: PostgREST writes NULL for one that only some rows name.
	const { data, error } = await sched(deps.db).from("events").insert(
		input.entries.map((f, i) => ({
			...columns(f),
			id: i === 0 ? masterId : crypto.randomUUID(),
			schedule_id: scheduleId,
			status: "confirmed",
			created_by: actor.userId,
			availability_behavior: f.availabilityBehavior ?? "disruptive",
			routine_id: f.routineId ?? null,
			recurrence_rule: i === 0 ? rule : null,
			recurrence_parent_id: i > 0 && rule ? masterId : null,
		})),
	).select("id");
	if (error) return writeRefusal(error);
	const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
	await setRoom(deps, actor.userId, ids, vetted.room);
	// As with the room, the entry is already saved, so a refused list is logged rather than reported as
	// a lost entry; the re-read says what stands.
	if (input.reminders) {
		const { error: refused } = await writeOwnReminders(deps.db, actor.userId, ids, input.reminders);
		if (refused) {
			console.error("[scheduling:entries] alerts not set", refused.code, refused.message);
		}
	}
	return ok({ events: await deps.reread(ids) }, { status: 201 });
}

/**
 * Edit one of the caller's own entries, past or not, and answer with it re-read, with every other row
 * the edit changed in `series`, and with the ids it took off the calendar in `removed`.
 *
 * Without a `scope` the edit reaches this one row. With one (Decision #712) it is planned first
 * ({@link planEdit}) and written whole by `scheduling.write_series`: `series` re-lays every occurrence
 * alike, so a new time, a moved day or a new rule reaches the series (a standalone entry with a rule
 * takes its first cadence, refused while anybody is invited), and `occurrence` takes the entry out of
 * its series with the edit, leaving a gap on its date. The routine and behaviour move first, with the
 * series, so a refusal there writes nothing; on a detached entry they move after, with it alone. The
 * room and the caller's own alerts then reach every row the edit did. A title, agenda or location
 * carrying a detail Tier 2 would mask for the people on the entry is a `422` on that field, with
 * nothing written.
 */
export async function updateEntry(
	input: UpdateEntryInput,
	actor: Caller,
	deps: EntryDeps,
): Promise<ServiceResult<{ event: CalendarEvent; series: CalendarEvent[]; removed: string[] }>> {
	const {
		eventId,
		room,
		routineId,
		availabilityBehavior,
		recurrenceRule,
		scope,
		reminders,
		...fields
	} = input;
	const refused = fieldsRefusal(fields) ?? await judge(deps.db, actor, eventId);
	if (refused) return refused;
	// Tier 1 (T&S P2c; PRD-D19, PRD-D21): a contact or payment detail in the title, agenda or location
	// the people seated on the entry read is refused before anything is written; Tier 2 masks whatever
	// reaches the row another way.
	const leaked = await screenSurface(
		[
			{ field: "title", text: fields.title },
			{ field: "description", text: fields.description, markup: true },
			{ field: "location", text: fields.location },
		],
		surfacePorts(actor, "event", "event", eventId),
	);
	if (leaked) return fail(leaked.status, leaked);
	const target = scope ? await readTarget(deps.db, eventId) : null;
	if (scope && !target) return fail(404, { message: GONE });
	const plan = target && scope ? planEdit(target, eventId, fields, scope, recurrenceRule) : null;
	if (plan && "message" in plan) {
		return fail(422, { message: plan.message, errors: { recurrenceRule: plan.message } });
	}
	if (plan && !target?.state && await hasGuests(deps.db, eventId)) {
		return fail(409, { message: HAS_GUESTS });
	}
	// A link the entry already holds is not asked about again: a stream that has since ended must not
	// stop its host renaming the entry.
	const unchanged = !!room?.link && room.link === await currentLink(deps.db, eventId);
	const vetted = await vetRoom(room, deps, unchanged);
	if ("refused" in vetted) return vetted.refused;

	const changes = organiseChanges(routineId, availabilityBehavior);
	const detaching = plan?.mode === "detach";
	const moved = changes && !detaching ? await organise(deps.db, eventId, changes) : null;
	if (moved?.error) return writeRefusal(moved.error);
	let laid: string[] = [];
	if (plan) {
		const { data, error } = await sched(deps.db).rpc("write_series", {
			p_event: eventId,
			p_plan: wirePlan(plan, fields),
		});
		if (error) return writeRefusal(error);
		laid = (data as { inserted?: string[] } | null)?.inserted ?? [];
	} else {
		const { data, error } = await sched(deps.db).from("events").update(columns(fields))
			.eq("id", eventId).is("archived_at", null).select("id");
		if (error) return writeRefusal(error);
		if (!data?.length) return fail(403, { message: NOT_HOST });
	}
	const late = changes && detaching ? await organise(deps.db, eventId, changes) : null;
	if (late?.error) return writeRefusal(late.error);

	// The live rows the edit reached: a taken-off master keeps the series' first date, and nothing else.
	const offAnchor = target?.state?.anchorArchived ? target.state.anchorId : null;
	const reached = plan?.mode === "series"
		? [...plan.keep.map((s) => s.id).filter((id) => id !== offAnchor), ...laid]
		: [eventId];
	const removed = plan && plan.mode !== "detach" ? plan.archive : [];
	if (vetted.room !== undefined) {
		await setRoom(deps, actor.userId, reached, vetted.room);
	} else if (laid.length) {
		const held = await heldRoom(deps.db, eventId);
		if (held) await setRoom(deps, actor.userId, laid, held);
	}
	await alertsFor(deps.db, actor.userId, eventId, reached, laid, reminders);

	// A master that left its series handed the rest to a copy, so they name a new master now.
	const handed = detaching && eventId === target?.state?.anchorId
		? target.state.live.map((r) => r.id)
		: [];
	const ids = [
		...new Set([
			eventId,
			...reached,
			...handed,
			...((moved?.data ?? []) as string[]),
			...((late?.data ?? []) as string[]),
		]),
	].filter((id) => !removed.includes(id));
	const rows = await deps.reread(ids);
	const event = rows.find((e) => e.id === eventId);
	return event
		? ok({ event, series: rows.filter((e) => e.id !== eventId), removed })
		: fail(500, { message: "The entry was saved but could not be re-read." });
}

/**
 * Give one of the caller's own entries a new generated room (Decision #700): the old link stops working
 * and a new one is minted on the same provider. `scheduling.regenerate_entry_room` holds the limit, and
 * a press inside it is a `429` whose `details.regenerateAfter` (epoch ms) says when it opens. `deps.db`
 * is already the caller's own client, and the door itself refuses anyone but the host.
 */
export async function regenerateRoom(
	eventId: string,
	deps: EntryDeps,
): Promise<ServiceResult<{ event: CalendarEvent }>> {
	if (!uuid.safeParse(eventId).success) return fail(403, { message: NOT_HOST });
	const { data, error } = await sched(deps.db).rpc("regenerate_entry_room", { p_event: eventId });
	if (error) return writeRefusal(error);
	const answer = (data ?? {}) as { ok?: boolean; reason?: string; after?: string | null };
	if (!answer.ok) {
		if (answer.reason === "cooldown" && answer.after) {
			const at = Date.parse(answer.after);
			const minutes = Math.max(1, Math.ceil((at - deps.now) / 60_000));
			return fail(429, {
				message: `You can make a new link again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
				details: { regenerateAfter: at },
			});
		}
		return fail(409, { message: answer.reason === "ended" ? ROOM_ENDED : NO_ROOM });
	}
	await deps.rooms?.mint([eventId]);
	const [event] = await deps.reread([eventId]);
	return event
		? ok({ event })
		: fail(500, { message: "The link was replaced but the entry could not be re-read." });
}

/** Take one of the caller's own entries off the calendar: cancelled and archived, never deleted. */
export async function removeEntry(
	input: RemoveEntryInput,
	actor: Caller,
	deps: EntryDeps,
): Promise<ServiceResult<{ eventId: string }>> {
	const refused = await judge(deps.db, actor, input.eventId);
	if (refused) return refused;
	const archive = () =>
		sched(deps.db).from("events")
			.update({ status: "cancelled", archived_at: new Date(deps.now).toISOString() })
			.eq("id", input.eventId).is("archived_at", null).select("id");
	let { data, error } = await archive();
	// A roster refused it. On a host's own entry that is their guests, who are told it is off, and only
	// then does it go. Anything else stays refused, in the withdrawal's own words.
	if (error?.code === "55000") {
		const withdrawn = await sched(deps.db).rpc("withdraw_invitation", { p_event: input.eventId });
		if (withdrawn.error) return writeRefusal(withdrawn.error);
		({ data, error } = await archive());
	}
	if (error) return writeRefusal(error);
	if (!data?.length) return fail(403, { message: NOT_HOST });
	return ok({ eventId: input.eventId });
}

/**
 * Set the caller's OWN alerts for one entry (Decision #388), or with `null` return them to their
 * default. Not a host's write: any seat may, so it has no {@link judge}, and the gate is that RLS lets
 * them read the row and `Own event reminders` lets them write their own line against it. A derived
 * entry's id has no row to hang one on, and an entry whose alerts come from elsewhere takes none.
 */
export async function setEntryReminders(
	input: SetEntryRemindersInput,
	actor: Caller,
	deps: EntryDeps,
): Promise<ServiceResult<{ event: CalendarEvent }>> {
	const { eventId, reminders } = input;
	if (!uuid.safeParse(eventId).success) return fail(409, { message: NO_ALERTS });
	const { data, error } = await sched(deps.db).from("events")
		.select("kind, status, source_connection_id, source_session_event_id, archived_at")
		.eq("id", eventId).maybeSingle();
	if (error) throw new Error(`scheduling.events read failed: ${error.message}`);
	const row = data as ReminderEligibilityRow | null;
	if (!row || row.archived_at) return fail(404, { message: GONE });
	if (!takesReminders(row)) return fail(409, { message: NO_ALERTS });
	const { error: refused } = reminders === null
		? await sched(deps.db).from("event_reminders").delete()
			.eq("event_id", eventId).eq("user_id", actor.userId)
		: await writeOwnReminders(deps.db, actor.userId, [eventId], reminders);
	if (refused?.code === "42501") return fail(403, { message: NOT_ON_IT });
	if (refused) return writeRefusal(refused);
	const [event] = await deps.reread([eventId]);
	return event
		? ok({ event })
		: fail(500, { message: "The reminders were saved but could not be re-read." });
}
// #endregion
