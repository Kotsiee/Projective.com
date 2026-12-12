import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { touchChrome } from "../user/chrome-cache.ts";
import { isReservedHandle } from "@projective/types/profile";
import type {
	AvailabilityParams,
	BookableSlot,
	CalendarEvent,
	CalendarPage,
	CalendarParams,
	ClashQuery,
	CreateEntriesInput,
	CreateRoutineInput,
	EventClashVerdict,
	InviteInput,
	MeetingLinkVerdict,
	OrganiseEntryInput,
	PersonalCalendarParams,
	RemoveEntryInput,
	Routine,
	SetEntryRemindersInput,
	RescheduleInput,
	RsvpInput,
	SchedulePage,
	ScheduleParams,
	SchedulingViewer,
	SlotGrid,
	SlotQuery,
	UpdateEntryInput,
	UpdateRoutineInput,
	WithdrawInviteInput,
} from "@projective/types/scheduling";
import {
	ANONYMOUS_VIEWER,
	checkMeetingLink,
	findSlot,
	type LiveStreamRef,
	redactEventForViewer,
	redactEventsForViewer,
	RESCHEDULE_REFUSAL_COPY,
	withClashCounts,
} from "@projective/types/scheduling";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { buildGrid, type GridRequest, judgeCustomStart } from "./slot-grid.ts";
import { type BandKind, readGridSource, type ScheduleOwner } from "./live-slots.ts";
import { readSchedulePage } from "./live-schedule-page.ts";
import { calendarWindow } from "./calendar-window.ts";
import {
	readCalendarEvent,
	readEntityCalendar,
	readEntries,
	readOpenReschedules,
	readPersonalCalendar,
	readProjectCalendar,
} from "./live-calendar.ts";
import { type EntityCalendarParams, projectEntityPage } from "./entity-calendar.ts";
import { type PlanRefusal, planReschedule, planRsvp } from "./coordination-plan.ts";
import { writeReschedule, writeRsvp } from "./live-coordination-writes.ts";
import {
	createEntries,
	type EntryDeps,
	regenerateRoom,
	removeEntry,
	setEntryReminders,
	updateEntry,
} from "./live-entries.ts";
import { type LiveStreamVerdict, verifyLiveStream } from "./live-stream-check.ts";
import { RoomBackendService } from "../integrations/RoomBackendService.ts";
import { createRoutine, organiseEntry, updateRoutine } from "./live-routines.ts";
import { GuestBackendService } from "./GuestBackendService.ts";
import { inviteToEvent, readClashes, withdrawInvitation } from "./live-invitations.ts";
import { type Catalog, loadCatalog } from "../explore/live-catalog.ts";
import { resolveListing } from "../explore/listing-source.ts";
import type { ExploreItem } from "@projective/types/explore";
import { getAnonClient, getUserClient } from "../../core/supabase.ts";
import { isBearerAuthorised } from "../../core/bearer.ts";
import { serverEnv } from "../../core/env.ts";
import type {
	ArchivePresetResult,
	BindListingAvailability,
	BlackoutInput,
	PresetListResult,
	SavePresetInput,
	SavePresetResult,
	ScheduleSettings,
} from "@projective/types/scheduling";
import type { BindListingAvailabilityResult } from "@projective/types/catalogue";
import { archivePreset, listPresets, type PresetDeps, savePreset } from "./live-presets.ts";
import { addBlackout, removeBlackout } from "./live-schedule-settings.ts";
import { bindListing } from "./live-preset-binding.ts";
import { compilePreset, extendPresetHorizons, type HorizonOutcome } from "./live-occurrences.ts";
import { COMPILE_HORIZON_DAYS, hardIssues, issueErrors } from "./preset-model.ts";
import {
	dateInZone,
	type SlotPreview,
	type SlotPreviewInput,
	type SlotPurpose,
	validate,
} from "@projective/types/scheduling";
import type { GridSource } from "./slot-grid.ts";
import { type PreviewContext, readPreviewContext } from "./live-slot-preview.ts";
import {
	callMinutesOf,
	CALLS_WEEKLY_NOTE,
	clipGrid,
	draftGridSource,
	followsTemplate,
	NO_SCHEDULE_NOTE,
	NO_SEATS_NOTE,
	NOBODY_DEFAULT_NOTE,
	NOBODY_LIBRARY_NOTE,
	noGrid,
	NOT_SCHEDULED_NOTE,
	pickOption,
	previewOptions,
	UNPUBLISHED_NOTE,
} from "./slot-preview.ts";

/**
 * ScheduleBackendService — the FAT server-side service behind the Calendar & Schedule surfaces: an
 * engagement's calendar, a team's or business's union of its engagements' calendars, the acting
 * account's own agenda, a `@handle`'s availability, a session
 * listing's schedule, and the bookable slot grids. Thin routes under `apps/web/routes/api/scheduling/*`
 * do only HTTP parsing + guard, then delegate here and map the returned {@link ServiceResult} to a
 * `Response`; the calendar routes call these directly for SSR first paint. Islands never reach this —
 * they `fetch` the routes via `ScheduleService`.
 *
 * **Two footings, both live.** The PUBLIC reads — a profile's availability, a session listing's
 * schedule, every bookable slot grid — read the published `scheduling.*` tables through the anonymous
 * client (`live-schedule-page.ts`, `live-slots.ts`): what they disclose is world-readable by policy,
 * so a guest and a member are answered identically. The PRIVATE reads — an engagement's calendar and
 * the personal agenda — and the coordination writes run as the signed-in reader (`live-calendar.ts`),
 * with RLS deciding which events, rosters and negotiations exist for them.
 *
 * **Every private response passes through the privacy projection.** Being able to READ an event row
 * (any member of an engagement can) is not the same as being one of its parties, so
 * {@link redactEventForViewer} is applied at this boundary, on the way out, on the read AND the write
 * paths: a member who is not on a meeting's roster receives its time and title and not its room, its
 * roster, its negotiation or its log. The seating it reads is by identity (`live-calendar.ts`).
 *
 * **The writes.** {@link ScheduleBackendService.respond} and {@link ScheduleBackendService.reschedule}
 * re-read the event exactly as its surface drew it (settled), ask the pure planner
 * (`coordination-plan.ts`) whether the move is allowed — every rule is the SSOT's own predicate — and
 * only then persist it through the service role (`live-coordination-writes.ts`), because the
 * coordination tables deliberately carry no client write policy. The answer is the event re-read
 * after the write, projected for the reader.
 */

// #region Helpers
/** The privacy projection's view of a reader: a party is decided by the seating, not by a handle. */
function viewerOf(actor: ReadActor): SchedulingViewer {
	return { authenticated: canReadLive(actor), handle: null };
}

/** A planner or writer refusal as a service result, carrying its machine-readable reason. */
function refusal<T>(r: PlanRefusal): ServiceResult<T> {
	const errors: Record<string, string> = { ...(r.errors ?? {}) };
	if (r.reason) errors.reason = r.reason;
	return fail<T>(r.status, {
		message: r.message ??
			(r.reason ? RESCHEDULE_REFUSAL_COPY[r.reason] : "That change could not be made."),
		errors: Object.keys(errors).length > 0 ? errors : undefined,
	});
}

function signInRequired<T>(what: string): ServiceResult<T> {
	return fail<T>(401, { message: `Sign in to ${what}.` });
}

function calendarUnavailable<T>(err: unknown): ServiceResult<T> {
	console.error("scheduling: calendar read failed", err);
	return fail<T>(503, { message: "The calendar could not be read. Please try again." });
}

/**
 * The privacy choke point every private page read passes through. Generic over the two page
 * envelopes because they differ in everything except the field that matters here.
 */
function projectPage<T extends { events: CalendarEvent[] }>(page: T, viewer: SchedulingViewer): T {
	return { ...page, events: redactEventsForViewer(page.events, viewer) };
}

/**
 * Run a preset operation as the signed-in owner: `401` without a session, `503` when the database
 * could not answer. Every refusal the doors raise is already a result by the time it gets here.
 */
async function asOwner<T>(
	label: string,
	actor: ReadActor,
	deps: Partial<PresetDeps>,
	run: (actor: ReadActor & { accessToken: string }, deps: PresetDeps) => Promise<ServiceResult<T>>,
): Promise<ServiceResult<T>> {
	if (!canReadLive(actor)) return signInRequired("manage your availability");
	try {
		return await run(actor, { ...deps, db: deps.db ?? getUserClient(actor.accessToken) });
	} catch (err) {
		console.error(`[scheduling:${label}]`, err instanceof Error ? err.message : err);
		return fail(503, {
			message: "Your availability could not be saved just now. Please try again.",
		});
	}
}

/** Ask YouTube or Twitch whether a pasted stream is on, with the app's Twitch credentials if set. */
function verifyStream(stream: LiveStreamRef): Promise<LiveStreamVerdict> {
	const env = serverEnv();
	const twitch = env.twitchClientId && env.twitchClientSecret
		? { clientId: env.twitchClientId, clientSecret: env.twitchClientSecret }
		: null;
	return verifyLiveStream(stream, { twitch });
}

/** The room doors behind the service role, for the entry writes (Decision #700). */
function entryRooms(): NonNullable<EntryDeps["rooms"]> {
	return {
		queueDev: RoomBackendService.devRooms()
			? (ids, hostId, provider) => RoomBackendService.queueDevRooms(ids, hostId, provider)
			: undefined,
		mint: (ids) => RoomBackendService.mintFor(ids),
	};
}

/**
 * Run a write on the caller's OWN entries as the caller (`live-entries.ts`): `401` without a
 * session, `503` when the database could not answer.
 */
async function asHost<T>(
	label: string,
	actor: ReadActor,
	deps: Partial<EntryDeps>,
	run: (actor: ReadActor & { accessToken: string }, deps: EntryDeps) => Promise<ServiceResult<T>>,
): Promise<ServiceResult<T>> {
	if (!canReadLive(actor)) return signInRequired("change your calendar");
	const now = deps.now ?? Date.now();
	try {
		return await run(actor, {
			db: deps.db ?? getUserClient(actor.accessToken),
			reread: deps.reread ?? ((ids) => readEntries(actor, ids, now)),
			now,
			rooms: deps.rooms ?? entryRooms(),
			verifyStream: deps.verifyStream ?? verifyStream,
		});
	} catch (err) {
		console.error(`[scheduling:${label}]`, err instanceof Error ? err.message : err);
		return fail(503, { message: "Your calendar could not be saved just now. Please try again." });
	}
}
// #endregion

/** How many guest emails a host's own press waits on. The sweep sends the rest within a minute. */
const SENT_WHILE_WAITING = 3;

export class ScheduleBackendService {
	/**
	 * The project-level (`/projects/[slug]/calendar`) or channel-level
	 * (`/projects/[slug]/[channel]/calendar`) calendar: the engagement's meetings, its stage due dates
	 * and the due dates of the tickets the reader can see on its board. `404` for a project (or a room)
	 * the reader may not see; `401` without a session.
	 */
	static async projectCalendar(
		params: CalendarParams,
		actor: ReadActor,
		now: number = Date.now(),
	): Promise<ServiceResult<{ page: CalendarPage }>> {
		if (!canReadLive(actor)) return signInRequired("view this calendar");
		let page: CalendarPage | null;
		try {
			page = await readProjectCalendar(actor, params, now);
		} catch (err) {
			return calendarUnavailable(err);
		}
		if (!page) return fail(404, { message: `No project found for "${params.projectId}".` });
		return ok({ page: projectPage(page, viewerOf(actor)) });
	}

	/**
	 * A team's or business's console Calendar (`/teams/:h/calendar`, `/businesses/:h/calendar`,
	 * Decision #308): the union of the calendars of `params.projectIds`, each read as the reader under
	 * RLS (`readEntityCalendar`), as one `entity` {@link CalendarPage} whose events each carry their
	 * project. A project the reader may not see is left out rather than refused, so there is no 404: an
	 * entity with no visible engagement has an empty calendar. `401` without a session; `503` when any
	 * project's calendar could not be read.
	 *
	 * With `params.owner` (Decision #725) the page also carries the entity's own entries, unattributed
	 * and seated for the reader (`viewerIsMember`; `viewerIsHost` only for a `manage_calendar` holder),
	 * and its `canCreate` says whether the reader may add one.
	 *
	 * The ids are the console's own detail read's, never a request's — and RLS would refuse a project
	 * the reader is not on even if they were.
	 */
	static async entityCalendar(
		params: EntityCalendarParams,
		actor: ReadActor,
		now: number = Date.now(),
	): Promise<ServiceResult<{ page: CalendarPage }>> {
		if (!canReadLive(actor)) return signInRequired("view this calendar");
		try {
			const page = await readEntityCalendar(actor, params, now);
			return ok({ page: projectEntityPage(page, viewerOf(actor)) });
		} catch (err) {
			return calendarUnavailable(err);
		}
	}

	/**
	 * The events among `eventIds` with a reschedule round still open, each with its proposals, read and
	 * settled as the calendar reads them and passed through the privacy projection. The catalogue's
	 * client drawer asks this for a buyer's calls, sittings and project meetings.
	 */
	static async openReschedules(
		eventIds: readonly string[],
		actor: ReadActor,
		now: number = Date.now(),
	): Promise<ServiceResult<{ events: CalendarEvent[] }>> {
		if (!canReadLive(actor)) return signInRequired("view your calendar");
		try {
			const events = await readOpenReschedules(actor, eventIds, now);
			return ok({ events: redactEventsForViewer(events, viewerOf(actor)) });
		} catch (err) {
			return calendarUnavailable(err);
		}
	}

	/**
	 * The acting account's OWN agenda (`/calendar`): their working hours, call windows and leave, the
	 * entries on their own schedule, the meetings they are on, their calls, and the due dates of the
	 * work they are on. There is no 404: a signed-in account always has a calendar, and an empty week
	 * is an empty week rather than a missing resource. Read over a window around `params.around`
	 * (`calendarWindow`), which the page reports as `window`.
	 */
	static async personalCalendar(
		actor: ReadActor,
		params: PersonalCalendarParams = {},
		now: number = Date.now(),
	): Promise<ServiceResult<{ page: SchedulePage }>> {
		if (!canReadLive(actor)) return signInRequired("view your calendar");
		try {
			const page = await readPersonalCalendar(
				actor,
				now,
				calendarWindow("personal", now, params.around),
			);
			// Here alone: this is the one page that IS the reader's time (`CalendarEvent.clashCount`).
			const stamped = { ...page, events: withClashCounts(page.events) };
			return ok({ page: projectPage(stamped, viewerOf(actor)) });
		} catch (err) {
			return calendarUnavailable(err);
		}
	}

	/**
	 * The acting account's next `hours` (Home's "Upcoming"): the same reader and the same redaction as
	 * {@link personalCalendar}, over the window from `now` instead of the agenda's months either side,
	 * so a sitting that is under way (started, not ended) is still in it. No clash counts: they belong
	 * to the agenda page alone.
	 */
	static async upcoming(
		actor: ReadActor,
		hours: number,
		now: number = Date.now(),
	): Promise<ServiceResult<{ page: SchedulePage }>> {
		if (!canReadLive(actor)) return signInRequired("view your schedule");
		const span = Math.min(Math.max(1, Math.round(hours)), 24 * 14) * 3_600_000;
		try {
			const page = await readPersonalCalendar(actor, now, { from: now, to: now + span });
			return ok({ page: projectPage(page, viewerOf(actor)) });
		} catch (err) {
			return calendarUnavailable(err);
		}
	}

	/**
	 * A `@handle`'s public availability (`/[handle]/availability`): their published working hours and
	 * call windows, their time off, and masked busy blocks — read live from `scheduling.*`
	 * (`live-schedule-page.ts`). `404` for a reserved or unknown handle, and for a profile that has
	 * published no schedule (there is nothing to show, and "no availability" would be a claim).
	 */
	static async availability(
		params: AvailabilityParams,
		_viewer: SchedulingViewer = ANONYMOUS_VIEWER,
		now: number = Date.now(),
	): Promise<ServiceResult<{ page: SchedulePage }>> {
		if (isReservedHandle(params.handle)) {
			return fail(404, { message: `"${params.handle}" is a reserved route, not a profile.` });
		}
		const handle = params.handle.replace(/^@+/, "");
		const owner = await profileOwnerOf(handle);
		if (owner === undefined) return scheduleUnavailable();
		if (!owner) return fail(404, { message: `No profile found for "${params.handle}".` });
		const page = await readSchedulePage(owner, {
			scope: "availability",
			title: "Availability",
			subtitle: null,
			ownerHandle: `@${handle}`,
			viewerCanBook: false,
			now,
		}, calendarWindow("public", now, params.around));
		if (page === undefined) return scheduleUnavailable();
		if (!page) return fail(404, { message: `@${handle} has not published their availability.` });
		// A slot opens a booking only where there is something to book: a discovery call.
		return ok({ page: { ...page, viewerCanBook: page.callOffer !== undefined } });
	}

	/**
	 * A session listing's public schedule (`/view/[entity]/schedule` and the listing page's scheduler
	 * stage): the provider's published working hours, time off and masked busy blocks. `404` for an
	 * unknown listing, or one whose provider has published no schedule.
	 */
	static async entitySchedule(
		params: ScheduleParams,
		_viewer: SchedulingViewer = ANONYMOUS_VIEWER,
		now: number = Date.now(),
	): Promise<ServiceResult<{ page: SchedulePage }>> {
		const catalog = await loadCatalog().catch(() => null);
		if (!catalog) return scheduleUnavailable();
		return listingSchedulePage(catalog, catalog.byId.get(params.entityId), params.entityId, now);
	}

	/**
	 * The schedule the OWNER's buyer simulation shows on a session listing's scheduler stage (Decision
	 * #217 (j)): the same public projection a buyer reads, resolved from the listing as its seller
	 * sees it now, so a draft listing's stage is not empty. A listing that is not the caller's is a
	 * 404, worded exactly as a missing one.
	 */
	static async simulatedEntitySchedule(
		params: ScheduleParams,
		owner: ReadActor,
		now: number = Date.now(),
	): Promise<ServiceResult<{ page: SchedulePage }>> {
		if (!canReadLive(owner)) return fail(401, { message: "Sign in to preview your listing." });
		const resolved = await resolveListing(params.entityId, { as: "owner", actor: owner });
		if (resolved === undefined) return scheduleUnavailable();
		if (!resolved) return fail(404, { message: `No item found for id "${params.entityId}".` });
		return listingSchedulePage(resolved.catalog, resolved.item, params.entityId, now);
	}

	/**
	 * Record the reader's own RSVP and answer with the refreshed event.
	 *
	 * A reader only ever answers for themselves: the seat is the roster row the reader was seated on
	 * BY IDENTITY, never an id the caller supplies, so there is no payload shape that could change
	 * somebody else's answer. Answering a finished event is refused — an RSVP is a statement about
	 * attending, and it cannot be made in the past tense.
	 */
	static async respond(
		input: RsvpInput,
		actor: ReadActor,
		now: number = Date.now(),
	): Promise<ServiceResult<{ event: CalendarEvent }>> {
		if (!canReadLive(actor)) return signInRequired("respond");
		try {
			const loaded = await readCalendarEvent(actor, input, now);
			if (!loaded) return fail(404, { message: "That event is no longer on this schedule." });
			const plan = planRsvp(loaded.event, input, now);
			if (!plan.ok) return refusal(plan);
			const refused = await writeRsvp(actor, loaded, plan.seat, input, now);
			if (refused) return refusal(refused);
			const after = await readCalendarEvent(actor, input, now);
			return after
				? ok({ event: redactEventForViewer(after.event, viewerOf(actor)) })
				: fail(500, { message: "The response was recorded but the event could not be re-read." });
		} catch (err) {
			return calendarUnavailable(err);
		}
	}

	/**
	 * Apply one move to an event's reschedule negotiation and answer with the refreshed event.
	 *
	 * Every refusal is a `RescheduleRefusalReason` with its copy attached, because a surface that has
	 * to guess why a control refused will guess differently from the server sooner or later. The rules
	 * are the planner's (`coordination-plan.ts`); this method sequences the re-read, the plan, the write
	 * and the second re-read, and decides nothing itself.
	 */
	static async reschedule(
		input: RescheduleInput,
		actor: ReadActor,
		now: number = Date.now(),
	): Promise<ServiceResult<{ event: CalendarEvent }>> {
		if (!canReadLive(actor)) return signInRequired("reschedule");
		try {
			const loaded = await readCalendarEvent(actor, input, now);
			if (!loaded) return fail(404, { message: "That event is no longer on this schedule." });
			const plan = planReschedule(loaded.event, input, now, viewerOf(actor));
			if (!plan.ok) return refusal(plan);
			const refused = await writeReschedule(actor, loaded, plan, now);
			if (refused) return refusal(refused);
			const after = await readCalendarEvent(actor, input, now);
			return after
				? ok({ event: redactEventForViewer(after.event, viewerOf(actor)) })
				: fail(500, { message: "The change was recorded but the event could not be re-read." });
		} catch (err) {
			return calendarUnavailable(err);
		}
	}

	// #region A host's own entries (Decision #328 (a))
	/**
	 * Create entries on the caller's own calendar (a daily series in one write) and answer with them
	 * as the agenda draws them. A new entry may start in the past (Decision #403); one that ends before
	 * it starts is a `422`. With `input.owner` they go on that team's or business's calendar instead
	 * (Decision #725): `403` unless the caller holds `manage_calendar` on it, `422` for a routine.
	 */
	static createEntries(
		input: CreateEntriesInput,
		actor: ReadActor,
		deps: Partial<EntryDeps> = {},
	): Promise<ServiceResult<{ events: CalendarEvent[] }>> {
		return asHost("create-entries", actor, deps, (a, d) => createEntries(input, a, d));
	}

	/** Edit one of the caller's own entries, past or not. `403` for an entry they do not host. */
	static updateEntry(
		input: UpdateEntryInput,
		actor: ReadActor,
		deps: Partial<EntryDeps> = {},
	): Promise<ServiceResult<{ event: CalendarEvent; series: CalendarEvent[]; removed: string[] }>> {
		return asHost("update-entry", actor, deps, (a, d) => updateEntry(input, a, d));
	}

	/**
	 * Replace the generated room on one of the caller's own entries (Decision #700). `429` inside the
	 * limit, with `details.regenerateAfter`; `409` for an entry with no generated room or one that ended.
	 */
	static regenerateEntryRoom(
		eventId: string,
		actor: ReadActor,
		deps: Partial<EntryDeps> = {},
	): Promise<ServiceResult<{ event: CalendarEvent }>> {
		return asHost("regenerate-room", actor, deps, (_, d) => regenerateRoom(eventId, d));
	}

	/**
	 * Vet a link a host is about to paste as a room (Decision #700): the allow-list first, then, for a
	 * YouTube or Twitch link, whether the stream is live or scheduled. Signed-in only, since the stream
	 * check reaches out to the platform.
	 */
	static async checkMeetingLink(
		link: string,
		actor: ReadActor,
		verify: (stream: LiveStreamRef) => Promise<LiveStreamVerdict> = verifyStream,
	): Promise<ServiceResult<MeetingLinkVerdict>> {
		if (!canReadLive(actor)) return signInRequired("check a meeting link");
		const check = checkMeetingLink(link);
		if (!check.ok) return fail(422, { message: check.message, errors: { link: check.message } });
		let stream: MeetingLinkVerdict["stream"] = null;
		if (check.stream) {
			const live = await verify(check.stream);
			if (!live.ok) return fail(422, { message: live.message, errors: { link: live.message } });
			stream = live.state;
		}
		return ok({
			url: check.url,
			provider: check.provider,
			platform: check.platform,
			label: check.label,
			stream,
		});
	}

	/** Take one of the caller's own entries off the calendar — archived, never deleted. */
	static removeEntry(
		input: RemoveEntryInput,
		actor: ReadActor,
		deps: Partial<EntryDeps> = {},
	): Promise<ServiceResult<{ eventId: string }>> {
		return asHost("remove-entry", actor, deps, (a, d) => removeEntry(input, a, d));
	}

	/**
	 * Seat people on one of the caller's own entries and tell them. The door judges it. A guest's email
	 * is sent straight away, so a host hears at once if it could not go.
	 */
	static async invite(
		input: InviteInput,
		actor: ReadActor,
		deps: Partial<EntryDeps> = {},
	): Promise<ServiceResult<{ event: CalendarEvent }>> {
		const res = await asHost("invite", actor, deps, (_a, d) => inviteToEvent(input, d));
		if (res.ok && input.emails.length > 0) {
			await GuestBackendService.sendDue(SENT_WHILE_WAITING);
		}
		return res;
	}

	/** Withdraw one invitation from one of the caller's own entries, and tell its person. */
	static async withdrawInvitation(
		input: WithdrawInviteInput,
		actor: ReadActor,
		deps: Partial<EntryDeps> = {},
	): Promise<ServiceResult<{ event: CalendarEvent }>> {
		const res = await asHost(
			"withdraw-invitation",
			actor,
			deps,
			(_a, d) => withdrawInvitation(input, d),
		);
		if (res.ok) await GuestBackendService.sendDue(SENT_WHILE_WAITING);
		return res;
	}

	/** What already holds the caller's own time across a span. */
	static clashes(
		query: ClashQuery,
		actor: ReadActor,
		deps: Partial<EntryDeps> = {},
	): Promise<ServiceResult<EventClashVerdict>> {
		return asHost("clashes", actor, deps, (a, d) => readClashes(query, a, d));
	}

	/** Set the caller's own alerts for an entry they hold, in any seat; `null` follows their default. */
	static setEntryReminders(
		input: SetEntryRemindersInput,
		actor: ReadActor,
		deps: Partial<EntryDeps> = {},
	): Promise<ServiceResult<{ event: CalendarEvent }>> {
		return asHost("set-entry-reminders", actor, deps, (a, d) => setEntryReminders(input, a, d));
	}
	// #endregion

	// #region Routines (Decision #389)
	/** Create a routine on the caller's own schedule, opening the schedule on first use. */
	static createRoutine(
		input: CreateRoutineInput,
		actor: ReadActor,
		deps: Partial<EntryDeps> = {},
	): Promise<ServiceResult<{ routine: Routine }>> {
		return asHost("create-routine", actor, deps, (a, d) => createRoutine(input, a, d));
	}

	/** Change or archive one of the caller's routines. `404` for one that is not theirs to see. */
	static updateRoutine(
		input: UpdateRoutineInput,
		actor: ReadActor,
		deps: Partial<EntryDeps> = {},
	): Promise<ServiceResult<{ routine: Routine }>> {
		return asHost("update-routine", actor, deps, (a, d) => updateRoutine(input, a, d));
	}

	/**
	 * Put an entry and its whole series in a routine or take them out, or set whether they hold their
	 * time, and answer with every row that changed. The one write an entry from a connected calendar
	 * takes, because nothing in it reaches a provider. `409` for a commitment asked to go passive.
	 */
	static organiseEntry(
		input: OrganiseEntryInput,
		actor: ReadActor,
		deps: Partial<EntryDeps> = {},
	): Promise<ServiceResult<{ events: CalendarEvent[] }>> {
		return asHost("organise-entry", actor, deps, (a, d) => organiseEntry(input, a, d));
	}
	// #endregion

	/**
	 * The **bookable slot grid** behind a session listing's Book modal and the discovery-call
	 * handshake: a window of days in the VIEWER's zone, and the offerable start times inside each.
	 *
	 * Built from the provider's PUBLISHED schedule — its bands of the given kind, its blackouts, its
	 * booking guards and its busy time (`live-slots.ts`) — by the pure builder in `slot-grid.ts`, which
	 * applies the same four rules the database's booking gate does. So a slot this grid offers is a slot
	 * the write accepts, and the grid a guest sees is the grid a member sees.
	 *
	 * **The grid discloses no more than the public schedule already does.** It reports that a time is
	 * free or spoken for, never who has it; busy time arrives as bare spans.
	 */
	static async slots(
		query: SlotQuery,
		input: SlotGridRequest,
		target: SlotTarget,
		now: number = Date.now(),
	): Promise<ServiceResult<{ grid: SlotGrid }>> {
		const source = await readGridSource(target.owner, target.kind, gridWindow(query, now), {
			blueprintId: target.blueprintId,
		});
		if (!source) return scheduleUnavailable();
		return ok({ grid: buildGrid(query, source, gridRequest(query, input, now)) });
	}

	/**
	 * Re-resolve one slot through the same reader the grid was drawn from, and answer whether it can
	 * still be taken.
	 *
	 * Every write path calls this rather than trusting the instants a caller sends: a caller who
	 * supplies their own start time can otherwise address a slot outside the provider's bands, inside
	 * their blackout, or one somebody else already holds — none of which the reader would ever offer.
	 */
	static async resolveSlot(
		query: SlotQuery,
		input: SlotGridRequest,
		target: SlotTarget,
		slotId: string,
		now: number = Date.now(),
	): Promise<ServiceResult<{ slot: BookableSlot; grid: SlotGrid }>> {
		const read = await ScheduleBackendService.slots(query, input, target, now);
		if (!read.ok || !read.data) return fail(read.status, { message: read.message });
		const grid = read.data.grid;
		const slot = findSlot(grid, slotId);
		if (!slot) {
			return fail(409, {
				message: "That time is no longer on this schedule. Pick another slot.",
				errors: { slotId: "slot_unavailable" },
			});
		}
		if (!slot.available) {
			return fail(409, {
				message: SLOT_REFUSAL_COPY[slot.reason ?? "slot_unavailable"] ??
					"That time is no longer available.",
				errors: { slotId: slot.reason ?? "slot_unavailable" },
			});
		}
		return ok({ slot, grid });
	}

	/**
	 * Resolve a CUSTOM start — a time the grid's cadence did not land on — through the same reader,
	 * and answer the slot it would occupy or why it cannot. The refusal is field-keyed to `startsAt`,
	 * so a modal pins it to the time control the buyer typed into.
	 */
	static async resolveCustomStart(
		query: SlotQuery,
		input: SlotGridRequest,
		target: SlotTarget,
		startsAt: number,
		now: number = Date.now(),
	): Promise<ServiceResult<{ slot: BookableSlot }>> {
		const source = await readGridSource(target.owner, target.kind, gridWindow(query, now), {
			blueprintId: target.blueprintId,
		});
		if (!source) return scheduleUnavailable();
		const resolved = judgeCustomStart(query, source, gridRequest(query, input, now), startsAt);
		if ("reason" in resolved) {
			return fail(409, {
				message: SLOT_REFUSAL_COPY[resolved.reason] ?? "That time is not available.",
				errors: { startsAt: resolved.reason },
			});
		}
		return ok({ slot: resolved.slot });
	}

	/**
	 * **"Preview bookable slots"** (Decision #702): the grid a booker would be offered for the acting
	 * owner's UNSAVED template — a dry run of {@link ScheduleBackendService.slots} that writes nothing.
	 *
	 * The owner's published schedule is read through the same reader a booker's grid is (bands,
	 * public blackouts, booking guards, free/busy), only what saving the template would rewrite is
	 * swapped in (`slot-preview.ts`: the default's weekly bands, a following service's compiled
	 * occurrences), and the one `buildGrid` decides every slot. So the preview cannot drift from the
	 * Book modal: it IS the Book modal's computation, over tomorrow's data.
	 *
	 * The template is judged as Save judges it: another zone, or a hard issue, is the same 422. Who
	 * books comes from the owner's own data — the calls their public offer lists (default template
	 * only) and every session service that follows the template — and a service's slot length, block
	 * and seats come from `deps.listingGrid`, which the booking service supplies, as it does for the
	 * Book modal. `401` without a session; `503` when the database could not answer.
	 */
	static async previewSlots(
		input: SlotPreviewInput,
		actor: ReadActor,
		deps: Partial<SlotPreviewDeps> = {},
	): Promise<ServiceResult<SlotPreview>> {
		if (!canReadLive(actor)) return signInRequired("preview your availability");
		try {
			const context = deps.context
				? await deps.context(actor)
				: await readPreviewContext(actor, getUserClient(actor.accessToken));
			return await previewFrom(input, context, {
				now: deps.now ?? Date.now(),
				source: deps.source ?? readGridSource,
				listingGrid: deps.listingGrid ?? (() => Promise.resolve(null)),
			});
		} catch (err) {
			console.error("[scheduling:preview-slots]", err instanceof Error ? err.message : err);
			return fail(503, { message: "The preview could not be drawn just now. Please try again." });
		}
	}

	// #region Availability presets (Decision #217)
	/** The acting owner's live presets (library first, then service forks) and who follows each. */
	static presets(
		actor: ReadActor,
		deps: Partial<PresetDeps> = {},
	): Promise<ServiceResult<PresetListResult>> {
		return asOwner("presets", actor, deps, listPresets);
	}

	/**
	 * Save a preset (plan §5.6): re-validated with `SavePresetInputSchema` and `validate()` — a hard
	 * issue is a `422`, soft issues return in `data.issues` — then written, compiled for the booking
	 * gate, and, when it is the default, mirrored into the weekly bands (`data.mirrored`), which the
	 * account chrome's presence pip and setup ring read (`touchChrome`).
	 */
	static async savePreset(
		input: SavePresetInput,
		actor: ReadActor,
		deps: Partial<PresetDeps> = {},
	): Promise<ServiceResult<SavePresetResult>> {
		const saved = await asOwner("save-preset", actor, deps, (a, d) => savePreset(input, a, d));
		if (saved.ok) await touchChrome(actor.userId);
		return saved;
	}

	/** Archive a preset; the listings bound to it fall back to the default and come back by slug. */
	static async archivePreset(
		id: string,
		actor: ReadActor,
		deps: Partial<PresetDeps> = {},
	): Promise<ServiceResult<ArchivePresetResult>> {
		const archived = await asOwner(
			"archive-preset",
			actor,
			deps,
			(a, d) => archivePreset(id, a, d),
		);
		if (archived.ok) await touchChrome(actor.userId);
		return archived;
	}

	/**
	 * Bind a Session or Group Session listing to the default preset, a library preset, or its own
	 * fork of one (`override`, idempotent: a second override rewrites the same fork).
	 */
	static bindListing(
		input: BindListingAvailability,
		actor: ReadActor,
		deps: Partial<PresetDeps> = {},
	): Promise<ServiceResult<BindListingAvailabilityResult>> {
		return asOwner("bind-listing", actor, deps, (a, d) => bindListing(input, a, d));
	}

	/** Book whole days off on the acting owner's schedule, then recompile its presets. */
	static addBlackout(
		input: BlackoutInput,
		actor: ReadActor,
		deps: Partial<PresetDeps> = {},
	): Promise<ServiceResult<ScheduleSettings>> {
		return asOwner("add-blackout", actor, deps, (a, d) => addBlackout(input, a, d));
	}

	/** Remove one blackout from the acting owner's schedule, then recompile its presets. */
	static removeBlackout(
		id: string,
		actor: ReadActor,
		deps: Partial<PresetDeps> = {},
	): Promise<ServiceResult<ScheduleSettings>> {
		return asOwner("remove-blackout", actor, deps, (a, d) => removeBlackout(id, a, d));
	}

	/**
	 * Compile one preset's occurrences over today → today + `horizonDays` in its schedule's zone and
	 * write them through the service-role door. Service role: no caller identity is involved.
	 */
	static async compileOccurrences(
		presetId: string,
		horizonDays: number = COMPILE_HORIZON_DAYS,
		now: number = Date.now(),
	): Promise<ServiceResult<{ spans: number }>> {
		try {
			const outcome = await compilePreset(presetId, { horizonDays, now });
			return outcome
				? ok({ spans: outcome.spans })
				: fail(404, { message: "That preset no longer exists." });
		} catch (err) {
			console.error("[scheduling:compile]", err instanceof Error ? err.message : err);
			return fail(503, { message: "The preset could not be compiled. Please try again." });
		}
	}

	/** The horizon job (`scheduling-availability-horizon`): recompile every preset running short. */
	static async extendHorizons(
		limit = 200,
		now: number = Date.now(),
	): Promise<ServiceResult<HorizonOutcome>> {
		try {
			return ok(await extendPresetHorizons({ limit, now }));
		} catch (err) {
			console.error("[scheduling:horizon]", err instanceof Error ? err.message : err);
			return fail(503, { message: "The availability horizon could not be extended." });
		}
	}

	/** Whether a request carries the scheduler's bearer token (`SCHEDULING_CRON_SECRET`). */
	static isCronAuthorised(authorization: string | null): boolean {
		return isBearerAuthorised(authorization, serverEnv().schedulingCronSecret);
	}
	// #endregion
}

// #region Slot grid plumbing
/** What a booking asks the grid for — the listing's (or the call flavour's) own parameters. */
export interface SlotGridRequest {
	/** The block size — `1` everywhere except a set-session package. */
	sessionCount: number;
	/** Each slot's length. Provider-set; never buyer-chosen. */
	durationMinutes: number;
	/** Seats still free per cohort occurrence (real occupancy), or `null` for a one-to-one grid. */
	seatsPerSession: number | null;
}

/** Whose schedule the grid is drawn from, and which of its bands a booking lands in. */
export interface SlotTarget {
	owner: ScheduleOwner;
	kind: BandKind;
	/**
	 * The listing's blueprint, when the gate judges this booking against its preset
	 * (`fn_book_session_slot`). Absent for a discovery call, which stays on the weekly bands
	 * (Decision #217 (d)).
	 */
	blueprintId?: string | null;
}

function gridRequest(query: SlotQuery, input: SlotGridRequest, now: number): GridRequest {
	return { ...input, purpose: query.purpose, subjectId: query.subjectId, now };
}

/**
 * The window of busy time and blackouts a grid needs: the rail plus padding either side (the builder
 * walks provider-local days one wider than the viewer's rail). Anchored on the page the rail is
 * SHOWING, never on today: `get_free_busy` answers at most 120 days from its `from`, so a window
 * starting at today went blind to commitments on any page past ~day 118 and offered taken slots.
 */
function gridWindow(query: SlotQuery, now: number): { from: number; to: number } {
	const DAY = 86_400_000;
	const start = Math.max(query.from ?? now, now);
	return { from: start - 2 * DAY, to: start + (query.days + 3) * DAY };
}

// #region Slot preview (Decision #702)
/** A following service's booking parameters, as the Book modal reads them from the listing. */
export interface PreviewListingGrid {
	purpose: SlotPurpose;
	input: SlotGridRequest;
}

/** What {@link ScheduleBackendService.previewSlots} reads through; a test passes stubs. */
export interface SlotPreviewDeps {
	now: number;
	/** The owner's schedule, call offer, services and live presets (`live-slot-preview.ts`). */
	context: (actor: ReadActor & { accessToken: string }) => Promise<PreviewContext>;
	/** The published schedule as a booker reads it (`readGridSource`). */
	source: (
		owner: ScheduleOwner,
		kind: BandKind,
		window: { from: number; to: number },
	) => Promise<GridSource | undefined>;
	/**
	 * A service's booking parameters: `null` when it is not booked from a schedule, `undefined` when
	 * it could not be read. Absent, no service can be previewed.
	 */
	listingGrid: (listingId: string) => Promise<PreviewListingGrid | null | undefined>;
}

/** The preview for a template once the owner's context is read. */
async function previewFrom(
	input: SlotPreviewInput,
	context: PreviewContext,
	deps: Pick<SlotPreviewDeps, "now" | "source" | "listingGrid">,
): Promise<ServiceResult<SlotPreview>> {
	const template = input.draft;
	const schedule = context.schedule;
	if (!schedule) return ok(noGrid([], NO_SCHEDULE_NOTE));
	if (template.timezone !== schedule.timezone) {
		const message = `Presets use your schedule's time zone (${schedule.timezone}).`;
		return fail(422, { message, errors: { timezone: message } });
	}
	const today = dateInZone(deps.now, schedule.timezone);
	const hard = hardIssues(
		validate({ timezone: schedule.timezone, rules: template.rules }, { today }),
	);
	if (hard.length) {
		return fail(422, { message: hard[0].message, errors: issueErrors(hard, template.rules) });
	}

	const following = context.services.filter((s) =>
		followsTemplate(s, template, context.livePresetIds)
	);
	const options = previewOptions(template, context.offer, following);
	if (!schedule.published) return ok(noGrid(options, UNPUBLISHED_NOTE));
	const chosen = pickOption(options, input.booker);
	if (!chosen) {
		return ok(noGrid(options, template.isDefault ? NOBODY_DEFAULT_NOTE : NOBODY_LIBRARY_NOTE));
	}

	const booker = chosen.booker;
	let purpose: SlotPurpose;
	let request: SlotGridRequest;
	if (booker.kind === "call") {
		// A call option exists only beside the offer that listed it.
		if (!context.offer) return ok(noGrid(options, NOBODY_DEFAULT_NOTE));
		purpose = "discovery_call";
		request = {
			sessionCount: 1,
			durationMinutes: callMinutesOf(context.offer, booker.callType),
			seatsPerSession: null,
		};
	} else {
		const listing = await deps.listingGrid(booker.listingId);
		if (listing === undefined) return scheduleUnavailable();
		if (!listing) return ok(noGrid(options, NOT_SCHEDULED_NOTE));
		purpose = listing.purpose;
		request = listing.input;
	}
	const query: SlotQuery = {
		subjectId: booker.kind === "call" ? "discovery-call" : booker.listingId,
		purpose,
		timezone: input.timezone ?? schedule.timezone,
		from: input.from,
		days: input.days,
		...(booker.kind === "call" ? { callType: booker.callType } : {}),
	};
	const read = await deps.source(schedule.owner, "working_hours", gridWindow(query, deps.now));
	if (!read) return scheduleUnavailable();
	const drafted = draftGridSource(read, template, booker.kind, deps.now);
	return ok({
		options,
		chosen: chosen.key,
		grid: clipGrid(
			buildGrid(query, drafted.source, gridRequest(query, request, deps.now)),
			input.from,
			input.days,
		),
		note: booker.kind === "call" && !drafted.callsSeeAll
			? CALLS_WEEKLY_NOTE
			: request.seatsPerSession === 0
			? NO_SEATS_NOTE
			: null,
	});
}
// #endregion

/**
 * The owner a `@handle` names, through `org.get_profile_owner` (a private profile resolves to nobody).
 * `undefined` when the database could not answer.
 */
async function profileOwnerOf(handle: string): Promise<ScheduleOwner | null | undefined> {
	try {
		const { data, error } = await getAnonClient().schema("org").rpc("get_profile_owner", {
			p_handle: handle,
		});
		if (error) return undefined;
		const owner = data as { owner_type: ScheduleOwner["type"]; owner_id: string } | null;
		return owner ? { type: owner.owner_type, id: owner.owner_id } : null;
	} catch {
		return undefined;
	}
}

/** The schedule a listing books into: its team's when team-owned, else its seller's. */
function listingScheduleOwner(catalog: Catalog, itemId: string): ScheduleOwner | null {
	const blueprint = catalog.blueprintBySlug.get(itemId);
	if (blueprint) {
		return blueprint.owner_team_id
			? { type: "team", id: blueprint.owner_team_id }
			: { type: "user", id: blueprint.freelancer_profile_id };
	}
	const product = catalog.productBySlug.get(itemId);
	if (product) {
		return product.owner_team_id
			? { type: "team", id: product.owner_team_id }
			: { type: "user", id: product.owner_user_id };
	}
	return null;
}

/** The public schedule page of a listing resolved in `catalog`; a 404 when it books into nothing. */
async function listingSchedulePage(
	catalog: Catalog,
	item: ExploreItem | undefined,
	entityId: string,
	now: number,
): Promise<ServiceResult<{ page: SchedulePage }>> {
	const owner = item ? listingScheduleOwner(catalog, item.id) : null;
	if (!item || !owner) return fail(404, { message: `No item found for id "${entityId}".` });
	const page = await readSchedulePage(owner, {
		scope: "schedule",
		title: item.title,
		subtitle: `With ${item.owner.name}`,
		ownerHandle: item.owner.handle,
		// A listing is bought from its lane (gate 10), never from a slot on this page.
		viewerCanBook: false,
		now,
	}, calendarWindow("public", now));
	if (page === undefined) return scheduleUnavailable();
	if (!page) {
		return fail(404, {
			message: `${item.owner.name} has not published a schedule for this listing.`,
		});
	}
	return ok({ page });
}

function scheduleUnavailable<T>(): ServiceResult<T> {
	return fail(503, { message: "The provider's schedule could not be read. Please try again." });
}
// #endregion

/**
 * The sentence a refused slot is explained with.
 *
 * Server-authored so the copy has ONE home: the picker's pre-flight check and the write's refusal
 * must say the same thing, or a buyer is told two different reasons for one failure depending on how
 * fast they clicked. Falls through to a neutral sentence for a reason this map has not been taught,
 * which is a missing string rather than a missing explanation.
 */
const SLOT_REFUSAL_COPY: Partial<Record<string, string>> = {
	taken: "Someone booked that time first. Pick another slot.",
	full: "Every seat in that session is taken.",
	past: "That time has already passed.",
	blackout: "The provider is away then.",
	slot_unavailable: "That time is no longer available.",
	inside_minimum_notice: "That is too soon — this provider needs more notice.",
	beyond_booking_horizon: "That is further ahead than this provider's calendar is open.",
	outside_call_window: "The provider does not take bookings at that time.",
	weekly_courtesy_cap_reached: "This provider has no free calls left this week.",
	requester_in_cooldown: "You have had a free call with this provider recently. Try again later.",
};
