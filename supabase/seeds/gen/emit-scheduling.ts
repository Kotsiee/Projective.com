/**
 * emit-scheduling.ts — `08_scheduling.sql`: every published schedule, its weekly bands, blackouts,
 * call settings and platforms, the commitments already on it, the discovery calls in flight, and the default availability preset
 *
 * Runs after identities, entities, listings and projects (a schedule is owned by a person or a team,
 * and a call may be about a listing). Nothing later depends on it, so it sorts after `08_comms.sql`
 * and before the hand-written search projection.
 *
 * The seed inserts as the table owner, so `auth.uid()` is NULL and the discovery-call booking gate
 * (`fn_enforce_call_request`) steps aside — it guards the CLIENT path. The calls below are still
 * written to satisfy it (inside the host's working hours, the configured length, the host's fee) so
 * the world reads the way a real one would.
 */

import {
	type AvailabilityRuleDraft,
	draftToRRule,
	type OwnerBand,
	RESCHEDULE_LOCKOUT_HOURS,
	SavePresetInputSchema,
	TEMPLATE_ANCHOR,
	VOTE_RESOLUTION_LEAD_HOURS,
} from "@projective/types/scheduling";
import { mirrorProjection } from "@server/services/scheduling/preset-model.ts";
import { SERVICES } from "./corpus.ts";
import { HEADER, id, insert, localAt, minutesOf, num, q, slugFor, uuidFor } from "./sql.ts";
import { type Lookup, party, persona, type World } from "./resolve.ts";
import {
	type Band,
	DISCOVERY_CALLS,
	PROJECT_MEETINGS,
	type ProjectMeetingSpec,
	SCHEDULES,
	type ScheduleSpec,
	type WeekSlot,
} from "./schedules.ts";

/** The schedule an owner key resolves to: the owner row, its zone, and the person who hosts calls. */
interface ResolvedSchedule {
	spec: ScheduleSpec;
	scheduleId: string;
	ownerType: "user" | "team";
	ownerId: string;
	hostUserId: string;
	timezone: string;
}

function resolveSchedule(world: Lookup, spec: ScheduleSpec): ResolvedSchedule {
	const who = party(world, spec.owner);
	const scheduleId = uuidFor("schedule", spec.owner);
	if (who.kind === "user") {
		return {
			spec,
			scheduleId,
			ownerType: "user",
			ownerId: who.persona.userId,
			hostUserId: who.persona.userId,
			timezone: who.persona.timezone,
		};
	}
	if (who.kind !== "team") {
		throw new Error(
			`schedules: "${spec.owner}" is a ${who.kind}; only people and teams publish schedules`,
		);
	}
	return {
		spec,
		scheduleId,
		ownerType: "team",
		ownerId: who.entity.entityId,
		hostUserId: who.entity.ownerUserId,
		timezone: who.entity.timezone,
	};
}

/** Refuse a spec the owner's Availability editor could not round-trip. */
function assertBands(owner: string, kind: string, bands: Band[]): void {
	for (const [weekday, start, end] of bands) {
		if (minutesOf(end) <= minutesOf(start)) {
			throw new Error(`schedules: ${owner} ${kind} band on ${weekday} ends before it starts`);
		}
	}
	for (let i = 0; i < bands.length; i++) {
		for (let j = i + 1; j < bands.length; j++) {
			const [da, sa, ea] = bands[i];
			const [db, sb, eb] = bands[j];
			if (da === db && minutesOf(sa) < minutesOf(eb) && minutesOf(sb) < minutesOf(ea)) {
				throw new Error(`schedules: ${owner} has overlapping ${kind} bands on weekday ${da}`);
			}
		}
	}
}

/**
 * Refuse a call the booking gate would refuse for its time: one that does not sit inside one band of
 * its host's working hours, where every call is booked (Decision #408).
 */
function assertInWorkingHours(
	host: ResolvedSchedule,
	key: string,
	slot: WeekSlot,
	minutes: number,
): void {
	const weekday = (slot.day + 1) % 7;
	const start = minutesOf(slot.time);
	const inside = host.spec.working.some(([day, from, to]) =>
		day === weekday && minutesOf(from) <= start && start + minutes <= minutesOf(to)
	);
	if (!inside) {
		throw new Error(`schedules: call "${key}" is outside ${host.spec.owner}'s working hours`);
	}
}

// #region Default preset
/** The owner's default availability preset, as the editor's Save would store it. */
interface DefaultPreset {
	name: string;
	description: string;
	rules: AvailabilityRuleDraft[];
}

const DAY_NAME = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Monday first, as the editor's week reads. */
const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0] as const;

/** 540 → "09:00", the `Band` spelling `schedules.ts` authors. */
function hhmm(minute: number): string {
	const two = (n: number) => String(n).padStart(2, "0");
	return `${two(Math.floor(minute / 60))}:${two(minute % 60)}`;
}

/** "Weekdays", "Monday to Thursday", "Friday", or "Monday, Wednesday and Friday". */
function daysLabel(days: readonly number[]): string {
	if (days.length === 7) return "Every day";
	if (days.length === 5 && days.every((d) => d >= 1 && d <= 5)) return "Weekdays";
	if (days.length === 1) return DAY_NAME[days[0]];
	const at = days.map((d) => MONDAY_FIRST.indexOf(d as typeof MONDAY_FIRST[number]));
	if (at.every((p, i) => i === 0 || p === at[i - 1] + 1)) {
		return `${DAY_NAME[days[0]]} to ${DAY_NAME[days[days.length - 1]]}`;
	}
	return new Intl.ListFormat("en-GB", { style: "long", type: "conjunction" })
		.format(days.map((d) => DAY_NAME[d]));
}

/**
 * The owner's default preset, authored from `spec.working`: one open-ended weekly rule for each set
 * of weekdays that share the same bands, shaped as a `SCHEDULE_TEMPLATES` rule is (anchored on
 * `TEMPLATE_ANCHOR`, priority 50, no price, no colour). The default template is the ONE source of
 * the weekly hours (Decision #408), so the bands below are this preset's mirror, never a second
 * authoring. Refused here if the Save door's own schema would refuse it.
 */
function defaultPresetOf(r: ResolvedSchedule): DefaultPreset {
	const groups = new Map<string, Pick<AvailabilityRuleDraft, "bands"> & { days: number[] }>();
	for (const weekday of MONDAY_FIRST) {
		const bands = r.spec.working
			.filter(([day]) => day === weekday)
			.map(([, from, to]) => ({ start: minutesOf(from), end: minutesOf(to) }))
			.sort((a, b) => a.start - b.start);
		if (!bands.length) continue;
		const key = bands.map((b) => `${b.start}-${b.end}`).join(",");
		const group = groups.get(key);
		if (group) group.days.push(weekday);
		else groups.set(key, { days: [weekday], bands });
	}
	const rules = [...groups.values()].map((g, i): AvailabilityRuleDraft => ({
		id: `hours-${i + 1}`,
		effect: "add",
		pattern: { type: "weekly", days: g.days, interval: 1 },
		condition: { unlessWeekdays: [] },
		bands: g.bands,
		startsOn: TEMPLATE_ANCHOR,
		endsOn: null,
		priority: 50,
		label: daysLabel(g.days),
		active: true,
		fee: null,
		colorToken: null,
	}));
	const description = `${
		rules.map((rule) =>
			`${rule.label}, ${rule.bands.map((b) => `${hhmm(b.start)}–${hhmm(b.end)}`).join(" and ")}`
		).join("; ")
	}.`;
	const checked = SavePresetInputSchema.safeParse({
		name: "Working hours",
		description,
		timezone: r.timezone,
		isDefault: true,
		scope: "library",
		rules,
	});
	if (!checked.success) {
		throw new Error(
			`schedules: ${r.spec.owner}'s default preset would be refused: ${checked.error.message}`,
		);
	}
	return { name: checked.data.name, description: checked.data.description, rules };
}

/**
 * The weekly bands `availability_rules` holds: the default preset's mirror, through the same
 * `mirrorProjection` its Save runs (`mirrorDefault`). Refuses a mirror that is not the whole preset,
 * carries a price or a colour the seed never authors, or disagrees with `spec.working`, which the
 * call checks below read.
 */
function mirroredBands(r: ResolvedSchedule, preset: DefaultPreset): OwnerBand[] {
	const projection = mirrorProjection(
		{ timezone: r.timezone, rules: preset.rules },
		TEMPLATE_ANCHOR,
	);
	if (!projection.full) {
		throw new Error(`schedules: ${r.spec.owner}'s default preset does not mirror whole`);
	}
	const shape = (b: { weekday: number; start: number; end: number }) =>
		`${b.weekday}@${b.start}-${b.end}`;
	const mirrored = projection.bands.map((b) => {
		if (b.feeAmountMinor !== null || b.colorToken !== null) {
			throw new Error(`schedules: ${r.spec.owner}'s mirror carries a price or a colour`);
		}
		return shape({ weekday: b.weekday, start: b.startMinute, end: b.endMinute });
	}).sort();
	const authored = r.spec.working
		.map(([weekday, from, to]) => shape({ weekday, start: minutesOf(from), end: minutesOf(to) }))
		.sort();
	if (mirrored.join() !== authored.join()) {
		throw new Error(
			`schedules: ${r.spec.owner}'s weekly bands [${authored}] are not its default preset's mirror [${mirrored}]`,
		);
	}
	return projection.bands;
}
// #endregion

/** A `WeekSlot` in the owner's zone as a SQL timestamptz expression, shifted by `plusMinutes`. */
function at(tz: string, slot: WeekSlot, plusMinutes = 0): string {
	return localAt(tz, slot.week, slot.day, minutesOf(slot.time) + plusMinutes);
}

export function emitScheduling(world: World): string {
	const out: string[] = [
		HEADER(
			"08_scheduling.sql — schedules, bands, blackouts, call settings, commitments, discovery calls, availability presets",
			"Generated from supabase/seeds/gen/schedules.ts. Times are wall-clock times in each owner's zone, placed relative to the current week.",
		),
	];

	const resolved = SCHEDULES.map((spec) => resolveSchedule(world, spec));
	const byOwner = new Map(resolved.map((r) => [r.spec.owner, r]));
	const defaults = new Map(resolved.map((r) => [r.spec.owner, defaultPresetOf(r)]));

	// #region Schedules
	out.push(insert(
		"scheduling.schedules",
		["id", "owner_type", "owner_id", "timezone", "is_published", "mask_external_events"],
		resolved.map((r) => [
			id(r.scheduleId),
			`${q(r.ownerType)}::scheduling.owner_type`,
			id(r.ownerId),
			q(r.timezone),
			r.spec.published ? "true" : "false",
			"true",
		]),
		"(owner_type, owner_id)",
	));
	// #endregion

	// #region Weekly bands (the default preset's mirror, Decision #408)
	const bandRows: string[][] = [];
	for (const r of resolved) {
		assertBands(r.spec.owner, "working_hours", r.spec.working);
		for (const band of mirroredBands(r, defaults.get(r.spec.owner)!)) {
			bandRows.push([
				id(
					uuidFor(
						"availability-rule",
						`${r.spec.owner}:working_hours:${band.weekday}:${hhmm(band.startMinute)}`,
					),
				),
				id(r.scheduleId),
				"'working_hours'::scheduling.availability_kind",
				String(band.weekday),
				String(band.startMinute),
				String(band.endMinute),
				"true",
			]);
		}
	}
	out.push(insert(
		"scheduling.availability_rules",
		["id", "schedule_id", "kind", "weekday", "start_minute", "end_minute", "is_active"],
		bandRows,
	));
	// #endregion

	// #region Blackouts
	out.push(insert(
		"scheduling.blackout_dates",
		["id", "schedule_id", "starts_at", "ends_at", "label", "label_is_public"],
		resolved.flatMap((r) =>
			(r.spec.blackouts ?? []).map((b, i) => [
				id(uuidFor("blackout", `${r.spec.owner}:${i}`)),
				id(r.scheduleId),
				at(r.timezone, b.from),
				at(r.timezone, b.to),
				q(b.label),
				b.public ? "true" : "false",
			])
		),
	));
	// #endregion

	// #region Call settings + platforms
	const withCalls = resolved.filter((r) => r.spec.call);
	out.push(insert(
		"scheduling.call_settings",
		[
			"schedule_id",
			"accepts_calls",
			"courtesy_enabled",
			"courtesy_duration_minutes",
			"courtesy_max_per_week",
			"courtesy_cooldown_days",
			"paid_enabled",
			"paid_duration_minutes",
			"fee_amount_minor",
			"fee_currency",
			"buffer_before_minutes",
			"buffer_after_minutes",
			"min_notice_minutes",
			"max_advance_days",
			"auto_confirm",
			"agenda_required",
			"preferred_provider_slug",
		],
		withCalls.map((r) => {
			const c = r.spec.call!;
			if (!c.courtesy && !c.paid) {
				throw new Error(`schedules: ${r.spec.owner} accepts calls but offers no flavour`);
			}
			if (r.spec.working.length === 0) {
				throw new Error(`schedules: ${r.spec.owner} takes calls but publishes no working hours`);
			}
			return [
				id(r.scheduleId),
				"true",
				c.courtesy ? "true" : "false",
				String(c.courtesy?.minutes ?? 15),
				String(c.courtesy?.maxPerWeek ?? 0),
				String(c.courtesy?.cooldownDays ?? 0),
				c.paid ? "true" : "false",
				String(c.paid?.minutes ?? 30),
				num(c.paid?.feeMinor ?? null),
				q(c.paid?.currency ?? null),
				String(c.bufferBefore),
				String(c.bufferAfter),
				String(c.noticeMinutes),
				String(c.advanceDays),
				c.autoConfirm ? "true" : "false",
				c.agendaRequired ? "true" : "false",
				q(c.platforms[0] ?? null),
			];
		}),
		"(schedule_id)",
	));
	out.push(insert(
		"scheduling.call_platforms",
		["schedule_id", "provider_slug", "position"],
		withCalls.flatMap((r) =>
			r.spec.call!.platforms.map((slug, position) => [id(r.scheduleId), q(slug), String(position)])
		),
		"(schedule_id, provider_slug)",
	));
	// #endregion

	// #region Commitments
	out.push(insert(
		"scheduling.events",
		[
			"id",
			"schedule_id",
			"kind",
			"status",
			"title",
			"starts_at",
			"ends_at",
			"is_masked",
			"created_by",
		],
		resolved.flatMap((r) =>
			(r.spec.events ?? []).map((e, i) => [
				id(uuidFor("schedule-event", `${r.spec.owner}:${i}`)),
				id(r.scheduleId),
				`${q(e.kind)}::scheduling.event_kind`,
				`'confirmed'::scheduling.event_status`,
				q(e.title),
				at(r.timezone, e.at),
				at(r.timezone, e.at, e.minutes),
				"false",
				id(r.hostUserId),
			])
		),
	));
	// #endregion

	// #region Discovery calls
	const callRows = DISCOVERY_CALLS.map((c) => {
		const host = byOwner.get(c.host);
		if (!host?.spec.call) {
			throw new Error(`schedules: call "${c.key}" is hosted by "${c.host}", who takes no calls`);
		}
		const settings = host.spec.call;
		const flavour = c.type === "paid" ? settings.paid : settings.courtesy;
		if (!flavour) {
			throw new Error(`schedules: call "${c.key}" is ${c.type}, which "${c.host}" does not offer`);
		}
		assertInWorkingHours(host, c.key, c.at, flavour.minutes);
		if (c.platform && !settings.platforms.includes(c.platform)) {
			throw new Error(
				`schedules: call "${c.key}" is on ${c.platform}, which "${c.host}" does not offer`,
			);
		}
		const requester = persona(world, c.requester);
		const start = at(host.timezone, c.at);
		const end = at(host.timezone, c.at, flavour.minutes);
		const confirmed = c.status === "confirmed" || c.status === "completed";
		const fee = c.type === "paid" ? settings.paid! : null;
		return [
			id(uuidFor("discovery-call", c.key)),
			id(host.scheduleId),
			id(host.hostUserId),
			id(requester.userId),
			`${q(c.type)}::scheduling.call_type`,
			`${q(c.status)}::scheduling.call_status`,
			start,
			end,
			confirmed ? start : "NULL",
			confirmed ? end : "NULL",
			q(requester.timezone),
			q(c.agenda),
			id(c.listing ? world.serviceId(c.listing) : null),
			q(c.platform),
			num(fee?.feeMinor ?? null),
			q(fee?.currency ?? null),
			`${start} - interval '${c.requestedDaysBefore * 24} hours'`,
			confirmed
				? `${start} - interval '${Math.max(1, c.requestedDaysBefore - 1) * 24} hours'`
				: "NULL",
			c.status === "completed" ? end : "NULL",
		];
	});
	out.push(insert(
		"scheduling.discovery_calls",
		[
			"id",
			"host_schedule_id",
			"host_user_id",
			"requester_user_id",
			"call_type",
			"status",
			"proposed_start",
			"proposed_end",
			"confirmed_start",
			"confirmed_end",
			"requester_timezone",
			"agenda",
			"service_blueprint_id",
			"provider_slug",
			"fee_amount_minor",
			"fee_currency",
			"proposed_at",
			"confirmed_at",
			"completed_at",
		],
		callRows,
	));
	// #endregion

	out.push(emitProjectMeetings(world));

	const presets = emitPresets(world, resolved, defaults);
	out.push(presets.sql);

	const cohorts = emitGroupCohorts(world, resolved);
	out.push(cohorts.sql);

	// A trailing marker, so a partial run is visible in the reset log.
	out.push(
		`-- scheduling: ${resolved.length} schedules, ${bandRows.length} bands, ${callRows.length} calls, ${PROJECT_MEETINGS.length} project meetings, ${presets.presets} presets, ${presets.bound} bound services.\n`,
	);
	return out.join("\n");
}

// #region Group cohorts (Decision #498)
/**
 * One cohort taking bookings on every seeded group-session listing (#453 (e)), shaped exactly as
 * `projects.open_cohort` leaves one: the listing's group engagement (`session_kind = 'group'`,
 * unlisted, active) and its "Sessions" stage; the cohort at the listing's cohort size, a minimum of
 * four, enrolment closing a day before the first sitting; the listing's sittings, the first on the
 * Tuesday three weeks out at 18:00 in the owner's zone and the rest a week apart at the same wall-clock
 * time; and each sitting's roster-less calendar mirror on the owner's schedule. Opened by the owner, so
 * the waitlist job finds it on its first tick.
 */
function emitGroupCohorts(
	world: World,
	resolved: readonly ResolvedSchedule[],
): { sql: string; cohorts: number } {
	const projects: string[][] = [];
	const stages: string[][] = [];
	const cohorts: string[][] = [];
	const sittings: string[][] = [];
	const mirrors: string[][] = [];
	for (const s of SERVICES) {
		if (s.model !== "group_session") continue;
		const principal = world.principals.get(s.owner);
		if (!principal) throw new Error(`cohorts: no principal owns "${s.owner}"`);
		const ownerKey = principal.entityKey ??
			[...world.personas.values()].find((p) => p.userId === principal.accountUserId)?.key;
		const schedule = resolved.find((r) => r.spec.owner === ownerKey);
		if (!schedule) {
			throw new Error(`cohorts: ${s.key} is a group session but its owner publishes no schedule`);
		}
		const owner = principal.accountUserId;
		const team = principal.kind === "team" ? principal.entityId ?? null : null;
		const projectId = uuidFor("cohort-engagement", s.key);
		const stageId = uuidFor("cohort-stage", s.key);
		const cohortId = uuidFor("cohort", `${s.key}:1`);
		const count = s.sessionCount ?? 1;
		const minutes = s.sessionMinutes ?? 60;
		const size = s.seatsPerSession ?? 12;
		const first = localAt(schedule.timezone, 3, 1, 18 * 60);

		projects.push([
			id(projectId),
			id(owner),
			id(team),
			q(s.title),
			q(slugFor("prj", `cohort-${s.key}`)),
			"'{}'::jsonb",
			q(s.summary),
			"'session'::public.project_format",
			"'standard'::projects.structure_variation",
			q("group"),
			"'active'::public.project_status",
			"'unlisted'::public.visibility",
			"'unlisted'::public.visibility",
			q(s.currency),
			"'fixed_price'::public.budget_type",
			id(world.serviceId(s.key)),
		]);
		stages.push([
			id(stageId),
			id(projectId),
			q("Sessions"),
			q(slugFor("stg", `cohort-${s.key}`)),
			"0",
			String(s.sessionPriceMinor ?? s.priceMinor),
		]);
		cohorts.push([
			id(cohortId),
			id(projectId),
			id(stageId),
			q(s.title),
			String(size),
			"'enrolling'::projects.cohort_status",
			String(Math.min(4, size)),
			`${first} - interval '24 hours'`,
			count > 1 ? q("weekly") : "NULL",
			id(owner),
		]);
		for (let k = 0; k < count; k++) {
			const start = localAt(schedule.timezone, 3 + k, 1, 18 * 60);
			const end = `${start} + interval '${minutes} minutes'`;
			const title = count === 1 ? s.title : `${s.title} — session ${k + 1} of ${count}`;
			const sittingId = uuidFor("cohort-sitting", `${s.key}:1:${k}`);
			sittings.push([
				id(sittingId),
				id(cohortId),
				q(title),
				q(slugFor("ssn", `cohort-${s.key}:1:${k}`)),
				start,
				end,
			]);
			mirrors.push([
				id(uuidFor("cohort-sitting-event", `${s.key}:1:${k}`)),
				id(schedule.scheduleId),
				id(projectId),
				"'session'::scheduling.event_kind",
				"'confirmed'::scheduling.event_status",
				q(title),
				start,
				end,
				"0",
				String(size),
				id(sittingId),
				id(owner),
			]);
		}
	}
	const sql = [
		insert(
			"projects.projects",
			[
				"id",
				"owner_user_id",
				"owner_team_id",
				"title",
				"slug",
				"description",
				"description_text",
				"format",
				"structure_variation",
				"session_kind",
				"status",
				"visibility",
				"publish_visibility",
				"currency",
				"budget_type",
				"source_blueprint_id",
			],
			projects,
		),
		insert(
			"projects.project_stages",
			["id", "project_id", "name", "slug", "sort_order", "unit_price_cents"],
			stages,
		),
		insert(
			"projects.cohorts",
			[
				"id",
				"project_id",
				"project_stage_id",
				"name",
				"max_seats",
				"status",
				"min_seats",
				"enrolment_closes_at",
				"cadence",
				"opened_by",
			],
			cohorts,
		),
		insert("projects.session_events", [
			"id",
			"cohort_id",
			"title",
			"slug",
			"start_time",
			"end_time",
		], sittings),
		insert(
			"scheduling.events",
			[
				"id",
				"schedule_id",
				"project_id",
				"kind",
				"status",
				"title",
				"starts_at",
				"ends_at",
				"attendee_count",
				"capacity",
				"source_session_event_id",
				"created_by",
			],
			mirrors,
		),
	].join("\n");
	return { sql, cohorts: cohorts.length };
}
// #endregion

// #region Availability presets
/**
 * One default library preset per seeded schedule, the owner's own hours ({@link defaultPresetOf}),
 * whose mirror is the weekly bands above, and every Session and Group Session blueprint bound to its
 * owner's preset. Not compiled: `compiled_from` / `compiled_through` stay NULL, so the booking gate
 * keeps reading the weekly bands above until the scheduling service compiles occurrences (Decision
 * #217 (d)); both say the same hours, so a preview of the unchanged default equals the live grid.
 */
function emitPresets(
	world: World,
	resolved: ResolvedSchedule[],
	defaults: ReadonlyMap<string, DefaultPreset>,
): { sql: string; presets: number; bound: number } {
	const presetRows: string[][] = [];
	const ruleRows: string[][] = [];
	const bandRows: string[][] = [];
	const presetByOwner = new Map<string, string>();
	for (const r of resolved) {
		const preset = defaults.get(r.spec.owner)!;
		const presetId = uuidFor("availability-preset", r.spec.owner);
		presetByOwner.set(r.spec.owner, presetId);
		presetRows.push([
			id(presetId),
			id(r.scheduleId),
			`'library'::scheduling.preset_scope`,
			q(preset.name),
			q(preset.description),
			"true",
		]);
		preset.rules.forEach((rule, position) => {
			const ruleId = uuidFor("recurrence-rule", `${r.spec.owner}:${rule.id}`);
			ruleRows.push([
				id(ruleId),
				id(presetId),
				"'working_hours'::scheduling.availability_kind",
				`${q(rule.effect)}::scheduling.rule_effect`,
				q(draftToRRule(rule)),
				q(rule.startsOn),
				q(rule.endsOn),
				String(rule.priority),
				`'{${rule.condition.unlessWeekdays.join(",")}}'::smallint[]`,
				q(rule.label),
				rule.active ? "true" : "false",
				String(position),
			]);
			rule.bands.forEach((band, bandPosition) => {
				bandRows.push([id(ruleId), String(bandPosition), String(band.start), String(band.end)]);
			});
		});
	}

	const bindings: Array<[string, string]> = [];
	for (const s of SERVICES) {
		if (s.model !== "session" && s.model !== "group_session") continue;
		const principal = world.principals.get(s.owner);
		if (!principal) throw new Error(`schedules: no principal owns "${s.owner}"`);
		const ownerKey = principal.entityKey ??
			[...world.personas.values()].find((p) => p.userId === principal.accountUserId)?.key;
		const presetId = ownerKey ? presetByOwner.get(ownerKey) : undefined;
		if (!presetId) {
			throw new Error(
				`schedules: ${s.key} is a session listing but its owner publishes no schedule to bind`,
			);
		}
		bindings.push([world.serviceId(s.key), presetId]);
	}

	const sql = [
		insert(
			"scheduling.availability_presets",
			["id", "schedule_id", "scope", "name", "description", "is_default"],
			presetRows,
		),
		insert(
			"scheduling.recurrence_rules",
			[
				"id",
				"preset_id",
				"kind",
				"effect",
				"rrule",
				"starts_on",
				"ends_on",
				"priority",
				"unless_weekdays",
				"label",
				"is_active",
				"position",
			],
			ruleRows,
		),
		insert(
			"scheduling.recurrence_rule_bands",
			["rule_id", "position", "start_minute", "end_minute"],
			bandRows,
			"(rule_id, position)",
		),
		...bindings.map(([blueprintId, presetId]) =>
			`UPDATE marketplace.service_blueprints SET availability_preset_id = ${
				id(presetId)
			} WHERE id = ${id(blueprintId)};\n`
		),
	].join("\n");
	return { sql, presets: presetRows.length, bound: bindings.length };
}
// #endregion

// #region Project meetings
const WEEKDAY_NAME = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/** "Thu 15:00" — how a slot reads in a history line, in the meeting's own zone. */
function slotLabel(slot: WeekSlot): string {
	return `${WEEKDAY_NAME[slot.day]} ${slot.time}`;
}

/** Order two slots in one zone: weeks, then days, then the wall-clock time. */
function slotKey(slot: WeekSlot): number {
	return (slot.week * 7 + slot.day) * 1440 + minutesOf(slot.time);
}

const RSVP_SUMMARY: Record<string, string> = {
	accepted: "Marked Going",
	rejected: "Marked Not going",
	tentative: "Marked Maybe",
};

type HistoryLine = (
	kind: string,
	actor: string | null,
	summary: string,
	detail: string | null,
	target: string | null,
	when: string,
) => void;

/**
 * The engagements' own meetings: the event rows, their rosters, the open negotiations with their
 * ballots and votes, and the history each has accumulated. Seeded as the table owner, so the
 * coordination tables' service-role-only write path is not in the way.
 */
function emitProjectMeetings(world: World): string {
	const events: string[][] = [];
	const attendees: string[][] = [];
	const reschedules: string[][] = [];
	const proposals: string[][] = [];
	const votes: string[][] = [];
	const history: string[][] = [];

	for (const m of PROJECT_MEETINGS) {
		const project = world.projects.get(m.project);
		if (!project) {
			throw new Error(`schedules: meeting "${m.key}" names unknown project "${m.project}"`);
		}
		const stageIndex = m.stage ? project.stages.findIndex((s) => s.key === m.stage) : -1;
		if (m.stage && stageIndex < 0) {
			throw new Error(`schedules: meeting "${m.key}" names unknown stage "${m.stage}"`);
		}
		const channelId = project.channelsByKey.get(m.stage ?? "general") ?? null;
		const meta = stageIndex >= 0
			? `Stage ${stageIndex + 1} · ${project.stages[stageIndex].name}`
			: project.title;
		const eventId = uuidFor("project_event", m.key);
		const host = persona(world, m.host);
		const created = `now() - interval '${m.createdDaysAgo * 24} hours'`;

		events.push([
			id(eventId),
			id(project.projectId),
			id(channelId),
			"'sync'::scheduling.event_kind",
			"'confirmed'::scheduling.event_status",
			q(m.title),
			at(m.tz, m.at),
			at(m.tz, m.at, m.minutes),
			q(m.meeting.provider),
			q(m.meeting.label),
			q(m.meeting.details ?? null),
			m.meeting.pending ? "true" : "false",
			q(meta),
			id(host.userId),
			created,
		]);

		const line: HistoryLine = (kind, actor, summary, detail, target, when) =>
			history.push([
				id(uuidFor("event_history", `${m.key}:${history.length}`)),
				id(eventId),
				q(kind),
				id(actor),
				q(summary),
				q(detail),
				q(target),
				when,
			]);

		// The organiser is seated as the host and never "responded": they called the meeting.
		const seats = new Map<string, string>();
		const hostSeat = uuidFor("event_attendee", `${m.key}:${m.host}`);
		seats.set(m.host, hostSeat);
		attendees.push([
			id(hostSeat),
			id(eventId),
			id(host.userId),
			"'host'::scheduling.attendee_role",
			"'accepted'::scheduling.rsvp_response",
			"NULL",
			"NULL",
			created,
		]);
		line("created", host.userId, `Scheduled ${m.title}`, null, null, created);

		for (const a of m.attendees) {
			const who = persona(world, a.who);
			const seat = uuidFor("event_attendee", `${m.key}:${a.who}`);
			seats.set(a.who, seat);
			const answered = a.response !== "pending" && a.respondedHoursAgo !== undefined
				? `now() - interval '${a.respondedHoursAgo} hours'`
				: null;
			attendees.push([
				id(seat),
				id(eventId),
				id(who.userId),
				`${q(a.role ?? "participant")}::scheduling.attendee_role`,
				`${q(a.response)}::scheduling.rsvp_response`,
				answered ?? "NULL",
				q(a.note ?? null),
				created,
			]);
			if (answered) {
				line("rsvp", who.userId, RSVP_SUMMARY[a.response], a.note ?? null, seat, answered);
			}
		}

		if (m.reschedule) {
			emitNegotiation(world, m, eventId, seats, reschedules, proposals, votes, line);
		}
	}

	return [
		insert(
			"scheduling.events",
			[
				"id",
				"project_id",
				"channel_id",
				"kind",
				"status",
				"title",
				"starts_at",
				"ends_at",
				"meeting_provider",
				"meeting_provider_label",
				"meeting_details",
				"meeting_pending",
				"meta",
				"created_by",
				"created_at",
			],
			events,
		),
		insert(
			"scheduling.event_attendees",
			["id", "event_id", "user_id", "role", "response", "responded_at", "note", "created_at"],
			attendees,
		),
		insert(
			"scheduling.event_reschedules",
			[
				"id",
				"event_id",
				"round",
				"mode",
				"status",
				"opened_by_user_id",
				"opened_at",
				"resolves_at",
				"resolved_proposal_id",
			],
			reschedules,
		),
		insert(
			"scheduling.reschedule_proposals",
			[
				"id",
				"reschedule_id",
				"starts_at",
				"ends_at",
				"proposed_by_user_id",
				"proposed_by_role",
				"proposed_at",
				"approved",
				"note",
			],
			proposals,
		),
		insert("scheduling.proposal_votes", [
			"id",
			"reschedule_id",
			"proposal_id",
			"attendee_id",
			"cast_at",
		], votes),
		insert(
			"scheduling.event_history",
			["id", "event_id", "kind", "actor_user_id", "summary", "detail", "target_id", "occurred_at"],
			history,
		),
	].join("\n");
}

/** One open negotiation: its round row, the slots on (and waiting for) the ballot, and the votes cast. */
function emitNegotiation(
	world: World,
	m: ProjectMeetingSpec,
	eventId: string,
	seats: Map<string, string>,
	reschedules: string[][],
	proposals: string[][],
	votes: string[][],
	line: HistoryLine,
): void {
	const r = m.reschedule!;
	const rescheduleId = uuidFor("event_reschedule", `${m.key}:0`);
	const opener = persona(world, m.host);
	const ballot = r.proposals.filter((p) => p.by === m.host);
	// A vote closes at the EARLIER of: the lead before the earliest slot ON THE BALLOT, and the meeting's
	// own lockout (`voteResolvesAt`). A slot still waiting for approval does not count, and a 1-on-1 has
	// no deadline at all. `fn_guard_reschedule_write` re-stamps it from the same rule as each proposal
	// row lands, so this is the value the database would have written anyway.
	const earliest = ballot.slice().sort((a, b) => slotKey(a.at) - slotKey(b.at))[0];
	const resolvesAt = r.mode === "vote" && earliest
		? `LEAST(${at(m.tz, earliest.at)} - interval '${VOTE_RESOLUTION_LEAD_HOURS} hours', ${
			at(m.tz, m.at)
		} - interval '${RESCHEDULE_LOCKOUT_HOURS} hours')`
		: "NULL";
	reschedules.push([
		id(rescheduleId),
		id(eventId),
		"0",
		q(r.mode),
		q(r.status),
		id(opener.userId),
		`now() - interval '${r.openedHoursAgo} hours'`,
		resolvesAt,
		"NULL",
	]);

	const proposalIds: string[] = [];
	r.proposals.forEach((p, i) => {
		if (p.minutes !== m.minutes) {
			throw new Error(
				`schedules: "${m.key}" proposes a ${p.minutes}-minute slot for a ${m.minutes}-minute meeting; a replacement keeps the meeting's length (fn_cap_reschedule_proposals)`,
			);
		}
		const by = persona(world, p.by);
		const role = p.by === m.host ? "host" : "attendee";
		const proposalId = uuidFor("reschedule_proposal", `${m.key}:0:${i}`);
		proposalIds.push(proposalId);
		const when = `now() - interval '${p.hoursAgo} hours'`;
		proposals.push([
			id(proposalId),
			id(rescheduleId),
			at(m.tz, p.at),
			at(m.tz, p.at, p.minutes),
			id(by.userId),
			q(role),
			when,
			role === "host" ? "true" : "false",
			q(p.note ?? null),
		]);
		line("proposal", by.userId, `Proposed ${slotLabel(p.at)}`, p.note ?? null, proposalId, when);
	});

	for (const v of r.votes ?? []) {
		const who = persona(world, v.who);
		const seat = seats.get(v.who);
		if (!seat) throw new Error(`schedules: "${v.who}" votes on "${m.key}" without a seat`);
		const when = `now() - interval '${v.hoursAgo} hours'`;
		votes.push([
			id(uuidFor("proposal_vote", `${m.key}:0:${v.who}`)),
			id(rescheduleId),
			id(proposalIds[v.proposal]),
			id(seat),
			when,
		]);
		line(
			"vote",
			who.userId,
			`Voted for ${slotLabel(r.proposals[v.proposal].at)}`,
			null,
			proposalIds[v.proposal],
			when,
		);
	}
}
// #endregion
