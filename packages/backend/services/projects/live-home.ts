import type { SupabaseClient } from "supabaseClient";
import {
	STAGE_DISPLAY_LABEL,
	type StageDisplay,
	SUBMISSION_AUTO_APPROVE_DAYS,
	submissionAutoApproveAt,
} from "@projective/types/projects";
import type { HomeAttentionItem } from "@projective/types/home";
import { cachedGlobal } from "../../core/kv.ts";
import { getUserClient } from "../../core/supabase.ts";
import type { ReadActor } from "../read-actor.ts";
import { projectsDb } from "./live-support.ts";
import { fetchStageDisplays, stageDisplayFallback } from "./stage-display.ts";

/**
 * live-home — the projects reads behind the signed-in `/home` command center (PRD-A1), each ONE
 * PostgREST query over every project the home reads for, never a per-project fan-out.
 *
 * Every query runs under the caller's own JWT, so row-level security decides what is visible: the
 * tickets they hold or answer for ("View tickets"), the submissions on stages they review or sent
 * ("View submissions"), the applications to projects they staff ("View own or owned applications")
 * and the invitations addressed to them ("View invitations as owner or invitee"). The project set is
 * the caller's own feed, narrowed to the acting principal by the page; nothing here widens it.
 *
 * The deadlines are the product's own: a submission's auto-approval
 * (`submission_auto_approve_days`, Decision #599), a claim's TTL (`claim_ttl_minutes`), a workload
 * report's hold (`tickets.hidden_until`) and an invitation's expiry — each read from the dial
 * `security.platform_params` holds, with the seeded value as the fallback the SQL uses too.
 */

// #region Inputs
/** A project the home reads for: its address, and which side of it the viewer is on. */
export interface HomeProjectRef {
	/** The project's uuid (the read key; never an address). */
	id: string;
	/** Its `prj-…` route slug. */
	slug: string;
	title: string;
	/** The viewer answers for it as the buyer — the owner, the client, an admin — so reviews, funds, staffs. */
	buyer: boolean;
}

/** An attention item before the page stamps its urgency against the clock. */
export type AttentionDraft = Omit<HomeAttentionItem, "urgency">;

/** What {@link fetchHomeAttention} answers: the items, and the sources that could not be read. */
export interface AttentionRead {
	items: AttentionDraft[];
	unavailable: string[];
}
// #endregion

// #region Platform dials
/** `claim_ttl_minutes`'s seeded value, as `projects.fn_release_expired_claims` falls back to it. */
export const CLAIM_TTL_DEFAULT_MINUTES = 1440;

/**
 * One numeric dial from `security.platform_params`, read once per 15 minutes per isolate — global
 * reference data, the same key `freshness.ts` caches `claim_ttl_minutes` under. An unreadable or
 * out-of-range value reads `fallback`.
 */
export function platformDial(
	accessToken: string,
	key: string,
	fallback: number,
	min = 1,
): Promise<number> {
	return cachedGlobal(["params", key], 15 * 60_000, async () => {
		const { data } = await getUserClient(accessToken).schema("security").from("platform_params")
			.select("value").eq("key", key).maybeSingle();
		const value = Number((data as { value?: unknown } | null)?.value);
		return Number.isFinite(value) && value >= min ? value : fallback;
	});
}
// #endregion

// #region Plumbing
const ATTENTION_LIMIT = 50;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Rows = PromiseLike<{ data: unknown; error: { message: string } | null }>;

/** The rows a query answered; THROWS on a refusal so the caller can name the source it lost. */
async function rows<T>(label: string, query: Rows): Promise<T[]> {
	const { data, error } = await query;
	if (error) throw new Error(`${label}: ${error.message}`);
	return Array.isArray(data) ? (data as T[]) : [];
}

function plural(n: number, one: string, many: (n: number) => string): string {
	return n === 1 ? one : many(n);
}

function quoted(title: string): string {
	const clean = title.trim().replace(/\s+/g, " ");
	return `“${clean.length > 80 ? `${clean.slice(0, 79)}…` : clean}”`;
}

function addMinutes(iso: string | null, minutes: number): string | null {
	if (!iso) return null;
	const at = Date.parse(iso);
	return Number.isFinite(at) ? new Date(at + minutes * 60_000).toISOString() : null;
}

function boardHref(slug: string, ticketSlug: string | null): string {
	return ticketSlug ? `/projects/${slug}/board?tkv=${ticketSlug}` : `/projects/${slug}/board`;
}

interface StageRow {
	id: string;
	project_id: string;
	name: string;
	sort_order: number;
	status: string | null;
}

/** The live stages of a set of projects, in each project's order. */
function readStages(db: SupabaseClient, projectIds: readonly string[]): Promise<StageRow[]> {
	return rows<StageRow>(
		"projects.project_stages",
		db.from("project_stages").select("id, project_id, name, sort_order, status")
			.in("project_id", [...projectIds]).is("archived_at", null)
			.order("project_id").order("sort_order"),
	);
}
// #endregion

// #region Attention
interface SubmissionRow {
	id: string;
	title: string;
	status: string;
	project_stage_id: string;
	ticket_id: string;
	sent_at: string | null;
	created_at: string;
}

interface TicketRow {
	id: string;
	slug: string | null;
	title: string;
	project_id: string;
	status: string;
	payment_status: string | null;
	claimed_at: string | null;
	due_date: string | null;
	hidden_until: string | null;
	updated_at: string | null;
}

interface ApplicationRow {
	id: string;
	project_id: string;
	created_at: string;
}

interface InvitationRow {
	id: string;
	project_id: string;
	project_stage_id: string | null;
	created_at: string;
	expires_at: string | null;
}

const TICKET_COLUMNS =
	"id, slug, title, project_id, status, payment_status, claimed_at, due_date, hidden_until, updated_at";

/**
 * Everything on the given projects that waits on the caller, plus the project invitations addressed
 * to them by identity. `invitations` is off for a home that may not join others' projects (a 13–17
 * account, or an entity home: an invitation names a person). Each source fails alone: its label goes
 * to `unavailable` and the rest still answer.
 */
export async function fetchHomeAttention(
	actor: ReadActor & { accessToken: string },
	projects: readonly HomeProjectRef[],
	options: { invitations: boolean },
): Promise<AttentionRead> {
	const db = projectsDb(actor);
	const byId = new Map(projects.map((p) => [p.id, p]));
	const allIds = projects.map((p) => p.id);
	const buyerIds = projects.filter((p) => p.buyer).map((p) => p.id);
	const unavailable: string[] = [];
	const settle = async <T>(label: string, run: () => Promise<T[]>): Promise<T[]> => {
		try {
			return await run();
		} catch (error) {
			console.warn(`[home:attention] ${error instanceof Error ? error.message : String(error)}`);
			unavailable.push(label);
			return [];
		}
	};

	const [ttlMinutes, autoApproveDays] = await Promise.all([
		platformDial(actor.accessToken, "claim_ttl_minutes", CLAIM_TTL_DEFAULT_MINUTES),
		platformDial(actor.accessToken, "submission_auto_approve_days", SUBMISSION_AUTO_APPROVE_DAYS),
	]);

	const buyerStages = buyerIds.length
		? await settle("submissions to review", () => readStages(db, buyerIds))
		: [];
	const stageById = new Map(buyerStages.map((s) => [s.id, s]));

	const [toReview, toFund, applications, held, invitations] = await Promise.all([
		buyerStages.length
			? settle("submissions to review", () =>
				rows<SubmissionRow>(
					"projects.stage_submissions (review)",
					db.from("stage_submissions")
						.select("id, title, status, project_stage_id, ticket_id, sent_at, created_at")
						.eq("status", "pending_review").in("project_stage_id", [...stageById.keys()])
						.order("created_at").limit(ATTENTION_LIMIT),
				))
			: Promise.resolve([]),
		buyerIds.length
			? settle("tickets to fund", () =>
				rows<TicketRow>(
					"projects.tickets (funding)",
					db.from("tickets").select(TICKET_COLUMNS)
						.eq("payment_status", "needs_funding").in("project_id", buyerIds)
						.is("archived_at", null).order("updated_at").limit(ATTENTION_LIMIT),
				))
			: Promise.resolve([]),
		buyerIds.length
			? settle("applications", () =>
				rows<ApplicationRow>(
					"projects.project_applications",
					db.from("project_applications").select("id, project_id, created_at")
						.eq("status", "pending").in("project_id", buyerIds)
						.order("created_at").limit(ATTENTION_LIMIT * 4),
				))
			: Promise.resolve([]),
		allIds.length
			? settle("your tickets", () =>
				rows<TicketRow>(
					"projects.tickets (held)",
					db.from("tickets").select(TICKET_COLUMNS)
						.eq("current_assignee_id", actor.userId)
						.in("status", ["claimed", "in_progress", "reported_hidden"])
						.in("project_id", allIds).is("archived_at", null)
						.order("updated_at").limit(ATTENTION_LIMIT),
				))
			: Promise.resolve([]),
		options.invitations
			? settle("invitations", () =>
				rows<InvitationRow>(
					"projects.project_invitations",
					db.from("project_invitations")
						.select("id, project_id, project_stage_id, created_at, expires_at")
						.eq("target_user_id", actor.userId).eq("status", "pending")
						.order("created_at").limit(ATTENTION_LIMIT),
				))
			: Promise.resolve([]),
	]);

	// A ticket back in progress after a review asked for changes is a revision, not fresh work: the
	// caller's latest submission on it says which.
	const working = held.filter((t) => t.status === "in_progress").map((t) => t.id);
	const latest = working.length
		? await settle(
			"your tickets",
			() =>
				rows<{ ticket_id: string; status: string; created_at: string }>(
					"projects.stage_submissions (own)",
					db.from("stage_submissions").select("ticket_id, status, created_at")
						.eq("submitted_by", actor.userId).in("ticket_id", working)
						.order("created_at", { ascending: false }).limit(ATTENTION_LIMIT * 4),
				),
		)
		: [];
	const latestStatus = new Map<string, string>();
	for (const row of latest) {
		if (!latestStatus.has(row.ticket_id)) latestStatus.set(row.ticket_id, row.status);
	}

	const invitedProjects = await invitationProjects(db, invitations, byId, settle);

	const items: AttentionDraft[] = [];

	for (const s of toReview) {
		const stage = stageById.get(s.project_stage_id);
		const project = stage ? byId.get(stage.project_id) : undefined;
		if (!stage || !project) continue;
		const sent = s.sent_at ?? s.created_at;
		items.push({
			id: `submission_review:${s.id}`,
			kind: "submission_review",
			side: "buyer",
			title: `Review ${quoted(s.title)}`,
			context: [project.title, stage.name],
			href: `/projects/${project.slug}/submissions`,
			dueAt: submissionAutoApproveAt(sent, autoApproveDays),
			since: sent,
			amount: null,
		});
	}

	for (const t of toFund) {
		const project = byId.get(t.project_id);
		if (!project) continue;
		items.push({
			id: `ticket_needs_funding:${t.id}`,
			kind: "ticket_needs_funding",
			side: "buyer",
			title: `Fund ${quoted(t.title)}`,
			context: [project.title],
			href: boardHref(project.slug, t.slug),
			dueAt: null,
			since: t.updated_at,
			amount: null,
		});
	}

	const applicationsByProject = new Map<string, ApplicationRow[]>();
	for (const a of applications) {
		applicationsByProject.set(a.project_id, [
			...(applicationsByProject.get(a.project_id) ?? []),
			a,
		]);
	}
	for (const [projectId, list] of applicationsByProject) {
		const project = byId.get(projectId);
		if (!project) continue;
		items.push({
			id: `application_pending:${projectId}`,
			kind: "application_pending",
			side: "buyer",
			title: plural(list.length, "Decide on an application", (n) => `Decide on ${n} applications`),
			context: [project.title],
			href: `/projects/${project.slug}/members?view=requests`,
			dueAt: null,
			since: list[0]?.created_at ?? null,
			amount: null,
		});
	}

	for (const t of held) {
		const project = byId.get(t.project_id);
		if (!project) continue;
		const base = { side: "seller" as const, context: [project.title], amount: null };
		if (t.status === "claimed") {
			items.push({
				...base,
				id: `claim_expiring:${t.id}`,
				kind: "claim_expiring",
				title: `Start ${quoted(t.title)} before the claim lapses`,
				href: boardHref(project.slug, t.slug),
				dueAt: addMinutes(t.claimed_at, ttlMinutes),
				since: t.claimed_at,
			});
		} else if (t.status === "reported_hidden") {
			items.push({
				...base,
				id: `workload_report:${t.id}`,
				kind: "workload_report",
				title: `Workload report open on ${quoted(t.title)}`,
				href: boardHref(project.slug, t.slug),
				dueAt: t.hidden_until,
				since: t.updated_at,
			});
		} else if (latestStatus.get(t.id) === "revisions_requested") {
			items.push({
				...base,
				id: `revision_requested:${t.id}`,
				kind: "revision_requested",
				title: `Revise ${quoted(t.title)}`,
				href: `/projects/${project.slug}/submissions`,
				dueAt: t.due_date,
				since: t.updated_at,
			});
		} else {
			items.push({
				...base,
				id: `ticket_in_progress:${t.id}`,
				kind: "ticket_in_progress",
				title: `Deliver ${quoted(t.title)}`,
				href: boardHref(project.slug, t.slug),
				dueAt: t.due_date,
				since: t.updated_at,
			});
		}
	}

	for (const invite of invitations) {
		const project = invitedProjects.get(invite.project_id) ?? null;
		items.push({
			id: `stage_invitation:${invite.id}`,
			kind: "stage_invitation",
			side: "seller",
			title: project
				? `Answer an invitation to ${quoted(project.title)}`
				: "Answer a project invitation",
			context: [invite.project_stage_id ? "A stage seat" : "The whole project"],
			href: project ? `/projects/${project.slug}` : "/notifications",
			dueAt: invite.expires_at,
			since: invite.created_at,
			amount: null,
		});
	}

	return { items, unavailable: [...new Set(unavailable)] };
}

/**
 * The address and title of each invited project the caller may read: their own feed's, else the
 * project row itself where its policy lets an invitee read it (a published, public project). An
 * invitation to a project they may not read yet keeps no address beyond its notification.
 */
async function invitationProjects(
	db: SupabaseClient,
	invitations: readonly InvitationRow[],
	known: ReadonlyMap<string, HomeProjectRef>,
	settle: <T>(label: string, run: () => Promise<T[]>) => Promise<T[]>,
): Promise<Map<string, { slug: string; title: string }>> {
	const out = new Map<string, { slug: string; title: string }>();
	const unknown: string[] = [];
	for (const invite of invitations) {
		const hit = known.get(invite.project_id);
		if (hit) out.set(invite.project_id, { slug: hit.slug, title: hit.title });
		else unknown.push(invite.project_id);
	}
	if (unknown.length === 0) return out;
	const found = await settle("invitations", () =>
		rows<{ id: string; slug: string; title: string }>(
			"projects.projects (invited)",
			db.from("projects").select("id, slug, title").in("id", [...new Set(unknown)]),
		));
	for (const row of found) out.set(row.id, { slug: row.slug, title: row.title });
	return out;
}
// #endregion

// #region Stage roll-up
/** A project's stages at a glance: how many are done of how many, and the one in front. */
export interface StageRollup {
	completed: number;
	total: number;
	current:
		| { title: string; status: StageDisplay["status"]; label: string; blocked: boolean }
		| null;
}

/**
 * Each project's stage roll-up, from `projects.get_stage_display_statuses` (the board's own status
 * rule, `deriveStageDisplayStatus` in SQL) over its live stages; a stage the reader did not answer
 * for reads the fallback over its stored settlement. A cancelled stage counts toward nothing. THROWS
 * when the stages themselves cannot be read.
 */
export async function fetchStageRollups(
	actor: ReadActor & { accessToken: string },
	projectIds: readonly string[],
): Promise<Map<string, StageRollup>> {
	const out = new Map<string, StageRollup>();
	if (projectIds.length === 0) return out;
	const db = projectsDb(actor);
	const [stages, facts] = await Promise.all([
		readStages(db, projectIds),
		fetchStageDisplays(db, projectIds),
	]);
	for (const id of projectIds) out.set(id, { completed: 0, total: 0, current: null });
	for (const stage of stages) {
		const rollup = out.get(stage.project_id);
		if (!rollup) continue;
		const display = facts.get(stage.id)?.display ?? stageDisplayFallback(stage.status, []);
		if (display.status === "cancelled") continue;
		rollup.total += 1;
		if (display.status === "completed") rollup.completed += 1;
		else if (!rollup.current) {
			rollup.current = {
				title: stage.name,
				status: display.status,
				label: STAGE_DISPLAY_LABEL[display.status],
				blocked: display.blocked,
			};
		}
	}
	return out;
}
// #endregion

// #region Submission events
/** One sent submission, for the activity stream. */
export interface SubmissionEventRow {
	id: string;
	title: string;
	/** ISO instant (milliseconds), for display and for ordering beside other sources. */
	sentAt: string;
	/** `sent_at` exactly as stored (microseconds kept) — the keyset position after this row. */
	keysetAt: string;
	projectId: string;
	stageName: string;
	/** Whether the caller sent it (they uploaded it) or received it (it was sent to them). */
	mine: boolean;
}

/** A keyset position in the submission stream: the `(sent_at, id)` of the last event already read. */
export interface SubmissionKeyset {
	at: string;
	id: string;
}

/** A stored timestamp as PostgREST writes one — the only shape a keyset `at` may take. */
const STORED_INSTANT_RE =
	/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)?$/;

/**
 * The submissions sent on the given projects, newest first, after `after` — the `(sent_at, id)`
 * keyset, so a page never repeats or skips one however many arrive meanwhile. Reads `limit + 1` to
 * learn whether another page exists. THROWS on a refusal.
 */
export async function fetchSubmissionEvents(
	actor: ReadActor & { accessToken: string },
	projectIds: readonly string[],
	after: SubmissionKeyset | null,
	limit: number,
): Promise<{ events: SubmissionEventRow[]; more: boolean }> {
	if (projectIds.length === 0) return { events: [], more: false };
	const db = projectsDb(actor);
	const stages = await readStages(db, projectIds);
	if (stages.length === 0) return { events: [], more: false };
	const stageById = new Map(stages.map((s) => [s.id, s]));
	let query = db.from("stage_submissions")
		.select("id, title, project_stage_id, submitted_by, sent_at")
		.in("project_stage_id", [...stageById.keys()]).neq("status", "draft")
		.not("sent_at", "is", null);
	// The keyset comes from an address the caller can edit: only a stored instant and a uuid reach the
	// filter, quoted, and the instant is used as stored so a row in the same millisecond is not skipped.
	if (after && STORED_INSTANT_RE.test(after.at) && UUID_RE.test(after.id)) {
		query = query.or(`sent_at.lt."${after.at}",and(sent_at.eq."${after.at}",id.lt.${after.id})`);
	}
	const found = await rows<
		{ id: string; title: string; project_stage_id: string; submitted_by: string; sent_at: string }
	>(
		"projects.stage_submissions (sent)",
		query.order("sent_at", { ascending: false }).order("id", { ascending: false }).limit(limit + 1),
	);
	const events = found.slice(0, limit).flatMap((row) => {
		const stage = stageById.get(row.project_stage_id);
		if (!stage) return [];
		return [{
			id: row.id,
			title: row.title,
			sentAt: new Date(row.sent_at).toISOString(),
			keysetAt: row.sent_at,
			projectId: stage.project_id,
			stageName: stage.name,
			mine: row.submitted_by === actor.userId,
		}];
	});
	return { events, more: found.length > limit };
}
// #endregion
