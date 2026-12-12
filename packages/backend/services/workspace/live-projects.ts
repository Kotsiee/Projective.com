import {
	type EntityProject,
	type EntityProjectParty,
	type EntityProjectPerson,
	EntityProjectSchema,
	type EntityProjectsRead,
	type EntityProjectStage,
	type WorkspaceKind,
} from "@projective/types/workspace";
import type { MoneyView } from "@projective/types/finance";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { publicObjectUrl } from "../../core/storage-url.ts";
import { clamp, clampOr } from "../../core/text.ts";
import { callRpc, type LiveActor } from "./live-support.ts";
import { avatarOf, dateLabel, isoOf, moneyOf, relativeLabel } from "./mappers.ts";

/**
 * live-projects — a team's or business's Projects module, read live (Decision #724).
 *
 * `org.get_workspace_projects` is the module's ONE read. Under the caller's session it decides who may
 * see it (an active member), which projects are the entity's (a team's stage seats; a business's
 * billed projects, drafts only for `manage_projects`), each stage's display status, the live W_i and —
 * only for a viewer who may open the entity's Finance — the escrow held and the contract value. This
 * layer bounds strings, builds public avatar URLs, formats dates against one request clock and turns
 * minor units into `MoneyView`s. A non-member is `403`, an unknown reference `404`.
 */

// #region I/O seam

/** Everything the projects read reaches outside this module; a unit test stubs `rpc`. */
export interface ProjectsIo {
	rpc: typeof callRpc;
}

/** The live implementation of {@link ProjectsIo}. */
export const projectsIo: ProjectsIo = { rpc: callRpc };

// #endregion

// #region Raw shapes

/** A face as the read embeds it: a name and the public avatar object. */
export interface RawProjectFace {
	kind?: string | null;
	handle?: string | null;
	name: string | null;
	avatar_bucket: string | null;
	avatar_path: string | null;
}

/** One assignee as the read answers it. */
export interface RawProjectAssignee extends RawProjectFace {
	wi: number | string | null;
	global_wi: number | string | null;
	wi_cap: number | string | null;
}

/** One stage as the read answers it. */
export interface RawProjectStage {
	slug: string;
	name: string | null;
	display_status: string | null;
	blocked: boolean | null;
	ours: boolean | null;
	due: string | null;
	wi: number | string | null;
	cap: number | string | null;
	held_minor: number | string | null;
}

/** One project as the read answers it. */
export interface RawEntityProject {
	slug: string;
	title: string | null;
	status: string;
	format: string;
	personal: boolean | null;
	currency: string | null;
	last_activity_at: string | null;
	due: string | null;
	stages_total: number | string | null;
	stages_done: number | string | null;
	wi: number | string | null;
	held_minor: number | string | null;
	value_minor: number | string | null;
	stages: RawProjectStage[] | null;
	assignees: RawProjectAssignee[] | null;
	counterparties: RawProjectFace[] | null;
}

/** The definer's answer: the projects, or why there are none to show this caller. */
export type RawProjectsAnswer =
	| {
		status: "ok";
		sees_money: boolean | null;
		sees_drafts: boolean | null;
		projects: RawEntityProject[] | null;
	}
	| { status: "not_found" }
	| { status: "forbidden" };

// #endregion

// #region Mapping

/** A non-negative number from a numeric the read may send as a string; `null` stays `null`. */
function numberOr(raw: number | string | null | undefined): number | null {
	if (raw === null || raw === undefined) return null;
	const value = Number(raw);
	return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : null;
}

/** A count, never negative. */
function countOf(raw: number | string | null | undefined): number {
	return Math.max(0, Math.trunc(Number(raw) || 0));
}

/** A positive cap, or `null` (a zero or missing cap is no cap). */
function capOf(raw: number | string | null | undefined): number | null {
	const value = numberOr(raw);
	return value !== null && value > 0 ? value : null;
}

/** Minor units in the project's currency as a `MoneyView`, or `null` when the read withheld them. */
function moneyOrNull(raw: number | string | null | undefined, currency: string): MoneyView | null {
	if (raw === null || raw === undefined || !currency) return null;
	return moneyOf(Math.max(0, Math.trunc(Number(raw) || 0)), currency);
}

/** A face's public avatar URL, or `""`. */
function avatarFor(raw: Pick<RawProjectFace, "avatar_bucket" | "avatar_path">): string {
	return avatarOf(
		raw.avatar_bucket && raw.avatar_path
			? publicObjectUrl(raw.avatar_bucket, raw.avatar_path)
			: null,
	);
}

/** One counterparty, or `null` without a name. */
export function toParty(raw: RawProjectFace): EntityProjectParty | null {
	const name = clamp(raw.name, 120);
	if (!name) return null;
	const kind = raw.kind === "business" || raw.kind === "team" ? raw.kind : "person";
	return { kind, name, avatar: avatarFor(raw) };
}

/** One assignee, or `null` without a handle (an erased or nameless account is nobody to show). */
export function toPerson(raw: RawProjectAssignee): EntityProjectPerson | null {
	const handle = clamp(raw.handle, 40);
	if (!handle) return null;
	return {
		handle,
		name: clampOr(raw.name, 120, `@${handle}`),
		avatar: avatarFor(raw),
		wi: numberOr(raw.wi) ?? 0,
		globalWi: numberOr(raw.global_wi),
		wiCap: capOf(raw.wi_cap),
	};
}

/** One stage. */
export function toStage(raw: RawProjectStage, currency: string, nowMs: number): EntityProjectStage {
	return {
		slug: clamp(raw.slug, 64),
		name: clampOr(raw.name, 160, "Stage"),
		status: (raw.display_status ?? "draft") as EntityProjectStage["status"],
		blocked: raw.blocked === true,
		ours: raw.ours !== false,
		dueLabel: raw.due ? dateLabel(raw.due, nowMs) || null : null,
		wi: numberOr(raw.wi),
		cap: capOf(raw.cap),
		held: moneyOrNull(raw.held_minor, currency),
	};
}

/**
 * One raw project → an {@link EntityProject}, or `null` when its shape drifted (logged). A row that
 * fails the schema is DROPPED rather than repaired: inventing a status or a slug would show the entity
 * work it is not doing.
 */
export function toEntityProject(raw: RawEntityProject, nowMs: number): EntityProject | null {
	const currency = clamp(raw.currency, 3).toUpperCase();
	const lastActivityAt = isoOf(raw.last_activity_at);
	const dueAt = isoOf(raw.due) || null;
	const parsed = EntityProjectSchema.safeParse({
		slug: clamp(raw.slug, 64),
		title: clampOr(raw.title, 160, "Untitled project"),
		status: raw.status,
		format: raw.format,
		personal: raw.personal === true,
		lastActivityAt,
		lastActivityLabel: clamp(relativeLabel(lastActivityAt, nowMs), 40),
		dueAt,
		dueLabel: dueAt ? dateLabel(dueAt, nowMs) || null : null,
		stagesDone: Math.min(countOf(raw.stages_done), countOf(raw.stages_total)),
		stagesTotal: countOf(raw.stages_total),
		wi: numberOr(raw.wi) ?? 0,
		held: moneyOrNull(raw.held_minor, currency),
		value: moneyOrNull(raw.value_minor, currency),
		stages: (raw.stages ?? []).map((s) => toStage(s, currency, nowMs)),
		assignees: (raw.assignees ?? []).flatMap((a) => {
			const person = toPerson(a);
			return person ? [person] : [];
		}),
		counterparties: (raw.counterparties ?? []).flatMap((c) => {
			const party = toParty(c);
			return party ? [party] : [];
		}),
	});
	if (parsed.success) return parsed.data;
	console.warn("[workspace:projects] row shape drifted; dropped", parsed.error.issues[0]?.message);
	return null;
}

// #endregion

// #region Read

/**
 * A team's or business's projects, addressed by its handle (or row id), as the caller. Exactly ONE
 * RPC. `404` when no entity of the kind holds the reference, `403` when the caller is not a member.
 */
export async function readProjects(
	kind: WorkspaceKind,
	ref: string,
	actor: LiveActor,
	nowMs: number = Date.now(),
): Promise<ServiceResult<EntityProjectsRead>> {
	const res = await projectsIo.rpc<RawProjectsAnswer>(actor, "org", "get_workspace_projects", {
		p_kind: kind,
		p_handle: ref.trim(),
	});
	if (!res.ok) return res.refusal;
	const answer = res.data;
	if (!answer || answer.status === "not_found") {
		return fail(404, { message: `No ${kind} found for "${ref}".` });
	}
	if (answer.status === "forbidden") {
		return fail(403, { message: `Only members see the ${kind}'s projects.` });
	}
	const seesMoney = answer.sees_money === true;
	return ok({
		seesMoney,
		seesDrafts: kind === "business" && answer.sees_drafts === true,
		projects: (answer.projects ?? []).flatMap((raw) => {
			const project = toEntityProject(raw, nowMs);
			return project ? [project] : [];
		}),
	});
}

// #endregion
