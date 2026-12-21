/**
 * emit-projects.ts — `06_projects.sql`: projects, stages, participants, assignments, invitations,
 * applications, tickets (with history), submissions (with deliverable files) and status history.
 *
 * Every row here is a consequence of the world spec's project narrative, so the money rows in 07
 * (escrows, releases, invoices) and the channels in 08 point at ids minted from the same keys.
 */

import {
	ago,
	ahead,
	arr,
	HEADER,
	id,
	insert,
	insertAbsent,
	jsonb,
	localAt,
	minutesOf,
	num,
	q,
	uuidFor,
} from "./sql.ts";
import { party, persona, type ResolvedProject, type World } from "./resolve.ts";
import { STAGE_DEADLINES, STAGE_STARTS } from "./schedules.ts";
import type { TicketSpec } from "./world.ts";

/**
 * The ticket statuses that are work (Decisions #165, #466). No ticket is born in one
 * (`projects.fn_ticket_insert_work_gate`, FCA N6): a ticket the world has in work is inserted Ready,
 * with nobody on it, and `07_finance.sql` moves it in by UPDATE once its escrow is held
 * ({@link workMoveOf}), so the gates every real path meets judge the seed too.
 */
export const WORK_STATUSES: ReadonlySet<string> = new Set(["claimed", "in_progress", "in_review"]);

/**
 * The status only a door enters, which no ticket is born in either (Decision #574, ruling (d)):
 * `completed` is reached through the client's approval. A ticket the world has completed is inserted To
 * do with its assignee (so the move holds nothing new) and completed by UPDATE after its escrow
 * ({@link workMoveOf}).
 */
export const DOOR_STATUSES: ReadonlySet<string> = new Set(["completed"]);

/**
 * When the world's ticket entered its status, in days ago: the instant its `status_changed` history row
 * carries, and for a ticket in work the instant its stage's clock starts from ({@link workMoveOf}).
 */
function statusEnteredDaysAgo(t: TicketSpec): number {
	return t.releasedDaysAgo ?? Math.max(0, (t.claimedDaysAgo ?? 1) - 1);
}

/** The ticket statuses whose entry starts a stage's clock (`projects.fn_stamp_stage_started`). */
const CLOCK_STATUSES: ReadonlySet<string> = new Set(["in_progress", "in_review"]);

/** Team assignees expand to their active members for participant/access rows. */
function assigneeUsers(world: World, key: string): string[] {
	const who = party(world, key);
	if (who.kind === "user") return [who.persona.userId];
	return who.entity.members.map((m) => persona(world, m.persona).userId);
}

export function emitProjects(world: World): string {
	const out: string[] = [
		HEADER(
			"06_projects.sql — projects, stages, hiring, tickets and submissions",
			"Slugs are minted deterministically (they satisfy the slug CHECKs, and the slug guard accepts an explicit slug on INSERT), so /projects/prj-… addresses survive a reset. A draft project is stored `unlisted` regardless of its requested publish visibility, per the setup SSOT.",
		),
	];

	const projects = [...world.projects.values()];

	// #region Projects + stages
	out.push(
		insert(
			"projects.projects",
			[
				"id",
				"client_business_id",
				"owner_user_id",
				"title",
				"slug",
				"description",
				"description_text",
				"format",
				"structure_variation",
				"status",
				"visibility",
				"publish_visibility",
				"currency",
				"budget_type",
				"budget_amount_cents",
				"timeline_preset",
				"target_project_start_date",
				"ip_ownership_mode",
				"nda_required",
				"portfolio_display_rights",
				"location_restriction",
				"language_requirement",
				"allow_deadline_bonuses",
				"created_at",
				"updated_at",
				"last_activity_at",
			],
			projects.map((p) => [
				id(p.projectId),
				id(p.clientBusinessId),
				id(p.ownerUserId),
				q(p.title),
				q(p.slug),
				jsonb({ text: p.summary }),
				q(p.summary),
				q(p.format),
				q(p.structure),
				q(p.status),
				q(p.status === "draft" ? "unlisted" : p.visibility),
				q(p.status === "draft" ? "public" : p.visibility),
				"'USD'",
				"'fixed_price'",
				String(p.budgetCents),
				"'sequential'",
				p.startsInDays >= 0 ? ahead(p.startsInDays) : ago(-p.startsInDays),
				"'exclusive_transfer'",
				"false",
				"'allowed'",
				arr(["Remote"]),
				arr(["English"]),
				String(p.allowDeadlineBonuses),
				ago(p.createdDaysAgo),
				ago(lastActivity(p)),
				ago(lastActivity(p)),
			]),
		),
	);

	out.push(
		insert(
			"projects.project_status_history",
			["id", "project_id", "actor_user_id", "from_status", "to_status", "reason", "created_at"],
			projects.flatMap((p) => {
				const rows: string[][] = [[
					id(uuidFor("status_history", `${p.key}:draft`)),
					id(p.projectId),
					id(p.ownerUserId),
					"NULL",
					"'draft'",
					"'Created'",
					ago(p.createdDaysAgo),
				]];
				if (p.status !== "draft") {
					rows.push([
						id(uuidFor("status_history", `${p.key}:${p.status}`)),
						id(p.projectId),
						id(p.ownerUserId),
						"'draft'",
						q(p.status),
						"'Published'",
						ago(Math.max(0, p.createdDaysAgo - 1)),
					]);
				}
				return rows;
			}),
		),
	);

	out.push(
		insertAbsent(
			"projects.project_stages",
			[
				"id::uuid",
				"project_id::uuid",
				"name",
				"slug",
				"description",
				"description_text",
				"sort_order",
				"status::stage_status",
				"skills",
				"unit_price_cents",
				"milestone",
				"completed_at::timestamptz",
				"seat_limit",
				"start_trigger_type::start_trigger_type",
				"fixed_start_date::timestamptz",
				"file_duration_mode",
				"file_due_date::timestamptz",
				"assignment_mode::projects.assignment_routing_mode",
				"created_at::timestamptz",
			],
			projects.flatMap((p) =>
				p.stages.map((s, i) => {
					const r = p.stagesByKey.get(s.key)!;
					const start = STAGE_STARTS[`${p.key}:${s.key}`];
					const deadline = STAGE_DEADLINES[`${p.key}:${s.key}`];
					return [
						id(r.id),
						id(p.projectId),
						q(s.name),
						q(r.slug),
						jsonb({ text: s.brief }),
						q(s.brief),
						String(i + 1),
						q(s.status),
						arr(s.skills),
						String(s.priceCents),
						q(s.status === "paid" ? "Accepted and paid" : ""),
						s.completedDaysAgo !== undefined ? ago(s.completedDaysAgo) : "NULL",
						"3",
						// A stage that opens on a set day carries it; every other one starts with its project
						// until {@link stageWaitsOf} names the stage it waits for.
						q(start ? "fixed_date" : "on_project_start"),
						start
							? localAt(start.tz, start.at.week, start.at.day, minutesOf(start.at.time))
							: "NULL",
						// A stage with a fixed deadline owes its work by that instant (the calendar draws it as
						// a pin); every other stage carries none rather than an invented one.
						deadline ? q("fixed_deadline") : "NULL",
						deadline
							? localAt(deadline.tz, deadline.at.week, deadline.at.day, minutesOf(deadline.at.time))
							: "NULL",
						q(s.assignmentMode ?? "open_pull"),
						ago(p.createdDaysAgo),
					];
				})
			),
		),
	);
	out.push(stageWaitsOf(projects));
	// #endregion

	// #region Participants, assignments, hiring
	const participants: string[][] = [];
	const assignments: string[][] = [];
	for (const p of projects) {
		if (p.clientBusinessId) {
			participants.push([
				id(uuidFor("participant", `${p.key}:business`)),
				id(p.projectId),
				"'business'",
				id(p.clientBusinessId),
				"'client'",
				ago(p.createdDaysAgo),
			]);
		}
		const seen = new Set<string>();
		for (const a of p.assignments) {
			const stage = p.stagesByKey.get(a.stage);
			if (!stage) {
				throw new Error(`world: assignment on "${p.key}" names unknown stage "${a.stage}"`);
			}
			const who = party(world, a.assignee);
			assignments.push([
				id(uuidFor("assignment", `${p.key}:${a.stage}:${a.assignee}`)),
				id(stage.id),
				q(who.kind === "user" ? "freelancer" : "team"),
				id(who.kind === "user" ? who.persona.userId : null),
				id(who.kind === "user" ? null : who.entity.entityId),
				id(persona(world, a.by).userId),
				"false",
				q(a.status),
				ago(a.daysAgo),
			]);
			for (const userId of assigneeUsers(world, a.assignee)) {
				if (seen.has(userId)) continue;
				seen.add(userId);
				participants.push([
					id(uuidFor("participant", `${p.key}:${userId}`)),
					id(p.projectId),
					"'freelancer'",
					id(userId),
					"'assignee'",
					ago(a.daysAgo),
				]);
			}
		}
	}
	out.push(
		insert(
			"projects.project_participants",
			["id", "project_id", "profile_type", "profile_id", "role", "created_at"],
			participants,
		),
	);
	out.push(
		insert(
			"projects.stage_assignments",
			[
				"id",
				"project_stage_id",
				"assignee_type",
				"freelancer_profile_id",
				"team_id",
				"assigned_by",
				"is_client_managed",
				"status",
				"created_at",
			],
			assignments,
		),
	);

	out.push(
		insert(
			"projects.project_invitations",
			[
				"id",
				"project_id",
				"project_stage_id",
				"target_user_id",
				"message",
				"offer_price_cents",
				"placeholder",
				"role",
				"inviter_user_id",
				"token",
				"status",
				"created_at",
				"expires_at",
				"accepted_at",
				"declined_at",
			],
			projects.flatMap((p) =>
				p.invitations.map((inv) => {
					const stage = inv.stage ? p.stagesByKey.get(inv.stage) : null;
					if (inv.stage && !stage) {
						throw new Error(`world: invitation on "${p.key}" names unknown stage "${inv.stage}"`);
					}
					const key = `${p.key}:${inv.to}:${inv.stage ?? "project"}`;
					return [
						id(uuidFor("invitation", key)),
						id(p.projectId),
						id(stage?.id),
						id(persona(world, inv.to).userId),
						q(inv.message),
						num(inv.offerCents ?? null),
						String(!!inv.placeholder),
						"'freelancer'",
						id(persona(world, inv.by).userId),
						q(uuidFor("invitation_token", key)),
						q(inv.status),
						ago(inv.daysAgo),
						ahead(14 - inv.daysAgo),
						inv.status === "accepted" ? ago(Math.max(0, inv.daysAgo - 1)) : "NULL",
						inv.status === "declined" ? ago(Math.max(0, inv.daysAgo - 1)) : "NULL",
					];
				})
			),
		),
	);

	const applications: string[][] = [];
	const targets: string[][] = [];
	for (const p of projects) {
		for (const app of p.applications) {
			const stage = p.stagesByKey.get(app.stage);
			if (!stage) {
				throw new Error(`world: application on "${p.key}" names unknown stage "${app.stage}"`);
			}
			const applicant = persona(world, app.by);
			const appId = uuidFor("application", `${p.key}:${app.by}:${app.stage}`);
			applications.push([
				id(appId),
				id(p.projectId),
				id(applicant.userId),
				"'freelancer'",
				id(applicant.userId),
				q(app.message),
				q(app.status),
				ago(app.daysAgo),
				ago(app.status === "pending" ? app.daysAgo : Math.max(0, app.daysAgo - 1)),
			]);
			targets.push([
				id(uuidFor("application_target", `${p.key}:${app.by}:${app.stage}`)),
				id(appId),
				"'stage'",
				id(stage.id),
			]);
		}
	}
	out.push(
		insert(
			"projects.project_applications",
			[
				"id",
				"project_id",
				"applicant_user_id",
				"applicant_type",
				"applicant_profile_id",
				"message",
				"status",
				"created_at",
				"updated_at",
			],
			applications,
		),
	);
	out.push(
		insert("projects.project_application_targets", [
			"id",
			"application_id",
			"target_type",
			"target_id",
		], targets),
	);
	// #endregion

	// #region Tickets
	const tickets: string[][] = [];
	const history: string[][] = [];
	for (const p of projects) {
		p.tickets.forEach((t, i) => {
			const r = p.ticketsByKey.get(t.key)!;
			const stage = p.stagesByKey.get(t.stage)!;
			const stageSpec = p.stages.find((s) => s.key === t.stage)!;
			const assignee = t.assignee ? persona(world, t.assignee) : null;
			const pinned = t.pinnedTo ? persona(world, t.pinnedTo) : null;
			const owner = persona(world, t.owner ?? p.owner);
			const createdDaysAgo = Math.min(p.createdDaysAgo, (t.claimedDaysAgo ?? 0) + 2 + i);
			// In work in the world: written Ready with nobody on it, moved in by 07 (WORK_STATUSES).
			const born = WORK_STATUSES.has(t.status);
			const finished = DOOR_STATUSES.has(t.status);
			tickets.push([
				id(r.id),
				id(p.projectId),
				id(stage.id),
				born ? "NULL" : id(assignee?.userId),
				id(pinned?.userId),
				q(r.slug),
				id(owner.userId),
				q(t.title),
				jsonb({ text: t.brief }),
				q(t.brief),
				q(born || finished ? "todo" : t.status),
				q(t.priority),
				jsonb([{ stage_id: stage.id, order: 0 }]),
				jsonb(t.tasks.map((task, ti) => ({
					id: uuidFor("task", `${p.key}:${t.key}:${ti}`),
					text: task.text,
					done: task.done,
					completed_by: task.done && assignee ? [assignee.userId] : [],
				}))),
				t.dueInDays === undefined
					? "NULL"
					: t.dueInDays >= 0
					? ahead(t.dueInDays)
					: ago(-t.dueInDays),
				q(t.payment),
				String(stageSpec.priceCents),
				t.payment === "released" ? String(stageSpec.priceCents) : "0",
				String(i),
				!born && t.claimedDaysAgo !== undefined ? ago(t.claimedDaysAgo) : "NULL",
				ago(createdDaysAgo),
				ago(
					t.releasedDaysAgo ??
						(t.claimedDaysAgo !== undefined ? Math.min(t.claimedDaysAgo, 1) : createdDaysAgo),
				),
			]);

			history.push([
				id(uuidFor("ticket_history", `${p.key}:${t.key}:created`)),
				id(r.id),
				id(owner.userId),
				"'created'",
				"NULL",
				id(stage.id),
				"NULL",
				"'backlog'",
				jsonb({ title: t.title }),
				ago(createdDaysAgo),
			]);
			if (assignee && t.claimedDaysAgo !== undefined) {
				history.push([
					id(uuidFor("ticket_history", `${p.key}:${t.key}:claimed`)),
					id(r.id),
					id(assignee.userId),
					"'reassigned'",
					id(stage.id),
					id(stage.id),
					"'todo'",
					"'claimed'",
					jsonb({ assignee: assignee.userId }),
					ago(t.claimedDaysAgo),
				]);
			}
			if (t.status === "in_progress" || t.status === "in_review" || t.status === "completed") {
				history.push([
					id(uuidFor("ticket_history", `${p.key}:${t.key}:${t.status}`)),
					id(r.id),
					id(t.status === "completed" ? owner.userId : (assignee?.userId ?? owner.userId)),
					"'status_changed'",
					id(stage.id),
					id(stage.id),
					t.status === "completed" ? "'in_review'" : "'claimed'",
					q(t.status),
					jsonb({}),
					ago(statusEnteredDaysAgo(t)),
				]);
			}
		});
	}
	out.push(
		insertAbsent(
			"projects.tickets",
			[
				"id::uuid",
				"project_id::uuid",
				"current_stage_id::uuid",
				"current_assignee_id::uuid",
				"pinned_assignee_id::uuid",
				"slug",
				"owner_user_id::uuid",
				"title",
				"description",
				"text_description",
				"status::ticket_status",
				"priority::projects.ticket_priority",
				"required_stages",
				"tasks",
				"due_date::timestamptz",
				"payment_status::payment_status",
				"unit_price_cents",
				"total_amount_paid",
				"sort_order",
				"claimed_at::timestamptz",
				"created_at::timestamptz",
				"updated_at::timestamptz",
			],
			tickets,
		),
	);
	out.push(
		insert(
			"projects.ticket_history",
			[
				"id",
				"ticket_id",
				"actor_id",
				"action_type",
				"previous_stage_id",
				"new_stage_id",
				"previous_status",
				"new_status",
				"changes",
				"created_at",
			],
			history,
		),
	);
	// #endregion

	// #region Submissions
	const submissions: string[][] = [];
	const submissionFiles: string[][] = [];
	for (const p of projects) {
		p.submissions.forEach((s, i) => {
			const submissionId = p.submissionsByKey.get(s.key)!;
			const ticket = p.tickets.find((t) => t.key === s.ticket)!;
			const ticketRow = p.ticketsByKey.get(s.ticket)!;
			const stage = p.stagesByKey.get(ticket.stage)!;
			const by = persona(world, s.by);
			const reviewer = s.reviewedBy ? persona(world, s.reviewedBy) : null;
			submissions.push([
				id(submissionId),
				id(stage.id),
				id(ticketRow.id),
				id(by.userId),
				q(s.notes),
				q(s.title),
				q(s.status),
				jsonb({ text: s.notes }),
				jsonb(
					ticket.tasks.flatMap((task, ti) =>
						task.done ? [uuidFor("task", `${p.key}:${s.ticket}:${ti}`)] : []
					),
				),
				String(i + 1),
				id(reviewer?.userId),
				reviewer ? ago(Math.max(0, s.daysAgo - 1)) : "NULL",
				s.feedback ? jsonb({ text: s.feedback }) : "NULL",
				s.revisionOf ? id(p.submissionsByKey.get(s.revisionOf)) : "NULL",
				ago(s.daysAgo),
				ago(reviewer ? Math.max(0, s.daysAgo - 1) : s.daysAgo),
			]);
			for (const file of world.submissionFiles.get(`${p.key}:${s.key}`) ?? []) {
				submissionFiles.push([
					id(uuidFor("submission_file", `${submissionId}:${file.id}`)),
					id(submissionId),
					id(file.id),
				]);
			}
		});
	}
	out.push(
		insert(
			"projects.stage_submissions",
			[
				"id",
				"project_stage_id",
				"ticket_id",
				"submitted_by",
				"notes",
				"title",
				"status",
				"description",
				"checked_item_ids",
				"number",
				"reviewed_by",
				"reviewed_at",
				"feedback",
				"revision_of",
				"created_at",
				"updated_at",
			],
			submissions,
		),
	);
	out.push(
		insert("projects.submission_files", ["id", "submission_id", "file_id"], submissionFiles),
	);
	// #endregion

	// #region Per-user project preferences (starred projects on the feed)
	const prefs: string[][] = [];
	for (const p of projects) {
		const viewers = new Set<string>([p.ownerUserId]);
		for (const a of p.assignments) for (const u of assigneeUsers(world, a.assignee)) viewers.add(u);
		for (const u of viewers) {
			const starred = p.key === "helia-wallet" || p.key === "atlas-analytics";
			prefs.push([
				id(u),
				id(p.projectId),
				String(starred),
				starred ? ago(Math.min(lastActivity(p), 1)) : "NULL",
				"false",
				ago(Math.min(lastActivity(p), 1)),
			]);
		}
	}
	out.push(
		insert(
			"projects.user_preferences",
			["user_id", "project_id", "is_starred", "starred_at", "is_archived", "last_viewed_at"],
			prefs,
			"(user_id, project_id)",
		),
	);
	// #endregion

	// A project's reviews are emitted with their anchors in 06_reviews.sql (emit-reviews.ts).

	return out.join("\n");
}

/**
 * The stages that wait for another (`dependent_on_stage`, Decision #593), written once every stage row
 * exists: `projects.fn_guard_stage_dependency` looks the predecessor up, and one INSERT … SELECT does
 * not promise its rows' order. A stage whose predecessor is already paid opened when that was paid, so
 * it carries that instant as `opened_at`; without it `projects.fn_guard_stage_open_work` would refuse
 * its seeded work, and the opening sweep would open it again and hold escrow on it. A stage still
 * waiting carries none, so the world may have no work on it: that is refused here, by name, rather than
 * by a trigger half-way through a reset.
 */
function stageWaitsOf(projects: readonly ResolvedProject[]): string {
	const rows = projects.flatMap((p) =>
		p.stages.filter((s) => s.waitsFor !== undefined).map((s) => {
			const at = `world: stage "${p.key}:${s.key}"`;
			const before = p.stages.find((x) => x.key === s.waitsFor);
			if (!before) throw new Error(`${at} waits for unknown stage "${s.waitsFor}"`);
			if (p.stages.indexOf(before) >= p.stages.indexOf(s)) {
				throw new Error(`${at} waits for "${before.key}", which is not above it`);
			}
			if (STAGE_STARTS[`${p.key}:${s.key}`]) {
				throw new Error(`${at} both waits for a stage and starts on a set day`);
			}
			const opened = before.status === "paid" ? before.completedDaysAgo : undefined;
			if (opened === undefined) {
				const busy = p.tickets.find((t) =>
					t.stage === s.key && (WORK_STATUSES.has(t.status) || DOOR_STATUSES.has(t.status))
				);
				if (busy) {
					throw new Error(
						`${at} is still waiting, but ticket "${busy.key}" is ${busy.status} on it`,
					);
				}
			}
			return [
				id(p.stagesByKey.get(s.key)!.id),
				id(p.stagesByKey.get(before.key)!.id),
				opened === undefined ? "NULL" : ago(opened),
			];
		})
	);
	if (!rows.length) return "-- projects.project_stages: no stage waits for another.\n";
	return `UPDATE projects.project_stages ps
SET start_trigger_type = 'dependent_on_stage',
    start_dependency_stage_id = v.waits_for::uuid,
    opened_at = v.opened_at::timestamptz
FROM (VALUES
${rows.map((r) => `  (${r.join(", ")})`).join(",\n")}
) AS v(id, waits_for, opened_at)
WHERE ps.id = v.id::uuid AND ps.start_dependency_stage_id IS NULL;
`;
}

/**
 * `07_finance.sql`'s moves into work (FCA N6). Each ticket the world has in work, written Ready with
 * nobody on it by {@link emitProjects}, is handed to its assignee and moved into its status by UPDATE
 * once its escrow is held, so `projects.fn_ticket_escrow_sync`'s gates (a held escrow, somebody to do
 * the work) judge it as they judge every real move. A ticket with no seeded escrow (an individual
 * client's, which `finance.escrows` rows here cannot carry) is held at the move from its payer's wallet,
 * as a claim holds it (`finance.fn_hold_ticket_escrow`), so the hold and its ledger row are the door's
 * own and the seed still conserves. The claim stamps `claimed_at` with the reset's
 * clock, so it is set back to the world's afterwards; so is each stage's clock
 * (`project_stages.started_at`, PM-WP4a), which the first move into `in_progress` or `in_review`
 * stamps with the reset's clock too: it is set back to the earliest instant the world's history has a
 * ticket on that stage entering work, so a seeded Fair Exit floor reads the time the work has really
 * had (Decision #602 (n)). `updated_at` keeps the move's own instant
 * (`trg_ticket_touch_updated_at` stamps every update). A completed ticket is completed the same way: its
 * released escrow is already seeded, so the completion releases nothing more.
 */
export function workMoveOf(world: World): string[] {
	const out: string[] = [];
	const clocks: string[] = [];
	for (const p of world.projects.values()) {
		const started = new Map<string, number>();
		for (const t of p.tickets) {
			if (CLOCK_STATUSES.has(t.status)) {
				const stageId = p.stagesByKey.get(t.stage)!.id;
				started.set(stageId, Math.max(started.get(stageId) ?? 0, statusEnteredDaysAgo(t)));
			}
		}
		for (const [stageId, daysAgo] of started) {
			clocks.push(
				`UPDATE projects.project_stages SET started_at = ${ago(daysAgo)} WHERE id = ${
					id(stageId)
				};`,
			);
		}
		for (const t of p.tickets) {
			if (t.status === "completed") {
				out.push(
					`UPDATE projects.tickets SET status = 'completed' WHERE id = ${
						id(p.ticketsByKey.get(t.key)!.id)
					};`,
				);
				continue;
			}
			if (!WORK_STATUSES.has(t.status)) continue;
			if (!t.assignee) {
				throw new Error(`world: ticket "${p.key}:${t.key}" is ${t.status} with nobody on it`);
			}
			const ticket = id(p.ticketsByKey.get(t.key)!.id);
			const assignee = persona(world, t.assignee);
			out.push(
				`UPDATE projects.tickets SET current_assignee_id = ${id(assignee.userId)}, status = ${
					q(t.status)
				} WHERE id = ${ticket};`,
			);
			if (t.claimedDaysAgo !== undefined) {
				out.push(
					`UPDATE projects.tickets SET claimed_at = ${ago(t.claimedDaysAgo)} WHERE id = ${ticket};`,
				);
			}
		}
	}
	return [...out, ...clocks];
}

/** The most recent thing that happened on a project, in days ago. */
function lastActivity(p: ResolvedProject): number {
	const candidates = [
		p.createdDaysAgo,
		...p.messages.map((m) => m.daysAgo),
		...p.submissions.map((s) => s.daysAgo),
		...p.invitations.map((i) => i.daysAgo),
		...p.applications.map((a) => a.daysAgo),
	];
	return Math.min(...candidates);
}
