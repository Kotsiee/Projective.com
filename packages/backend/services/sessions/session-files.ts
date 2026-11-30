import type { SupabaseClient } from "supabaseClient";
import {
	type RevealSessionFilesResult,
	RevealSessionFilesResultSchema,
	type SessionFileLocation,
	SessionFileLocationSchema,
	type SessionFiles,
	SessionFilesSchema,
	SessionPlanVersionFileSchema,
} from "@projective/types/projects";
import { sessionOriginalLocation } from "@projective/types/files";
import { SlidingWindowLimiter } from "../../core/rate-limit.ts";
import { copyObject } from "../../core/storage-signed.ts";
import { fetchStoredObject } from "../../core/storage-stream.ts";
import { getServiceClient, getUserClient, isProjectsBackendLive } from "../../core/supabase.ts";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { isAssetId } from "../files/inspect-dto.ts";
import {
	type DeliveryRequest,
	PREPARING_RETRY_SECONDS,
	settleDelivery,
} from "../catalogue/delivery.ts";
import type { StreamedAsset } from "../media/stream.ts";

/**
 * session-files — a session plan's files, from the seller's library to the buyer on each file's reveal
 * policy (MARKETPLACE SC12, Decision #638; ASSET_DELIVERY_ARCHITECTURE.md §10).
 *
 * Four jobs:
 *
 *  1. **Materialise** — publishing froze a version (`catalogue.fn_freeze_session_plan_version`); this
 *     copies its files into `originals/sessions/…` as the service role and stamps it ready, as a
 *     product's are (ruling A6, extended by #638 (1)).
 *  2. **List** — `projects.session_files` under the caller's JWT: an attendee's files with their state,
 *     or the host's sittings to reveal.
 *  3. **Stream** — `projects.session_file_location` under the caller's JWT is the gate (the policy is
 *     judged in the database at request time, never here); only then do the bytes move, as the service
 *     role, with the delivery header policy. Every refusal is the same 404.
 *  4. **Reveal** — `projects.reveal_session_files`, the host's Reveal now, which tells the attendees.
 */

const NOT_FOUND = "That file isn't available.";
const UNREACHABLE = "Files can't be reached just now. Please try again.";
const PREPARING = "This file is being prepared. Try again in a moment.";
const SLUG_RE = /^prj-[23456789abcdefghjkmnopqrstuvwxyz]{10}$/;

// #region Materialise
interface VersionRow {
	id: string;
	blueprint_id: string;
	manifest: unknown;
	ready_at: string | null;
}

/** The files of a stored manifest that parse; a malformed entry is skipped, never thrown on. */
function manifestFiles(manifest: unknown): { fileId: string }[] {
	if (!Array.isArray(manifest)) return [];
	return manifest.flatMap((entry) => {
		const parsed = SessionPlanVersionFileSchema.safeParse(entry);
		return parsed.success ? [{ fileId: parsed.data.fileId }] : [];
	});
}

/**
 * Copy one session plan version's files into `originals` and stamp it ready. Answers whether it is
 * ready. Service role throughout, reached only after a seller's publish or a buyer's gate has passed.
 */
export async function materialiseSessionVersion(versionId: string): Promise<boolean> {
	const svc = getServiceClient();
	const { data, error } = await svc.schema("catalogue").from("session_plan_versions")
		.select("id, blueprint_id, manifest, ready_at").eq("id", versionId).maybeSingle();
	if (error || !data) return false;
	const version = data as VersionRow;
	if (version.ready_at) return true;

	const files = [...new Map(manifestFiles(version.manifest).map((f) => [f.fileId, f])).values()];
	if (files.length > 0) {
		const sources = await svc.schema("files").from("items")
			.select("id, bucket_id, storage_path").in("id", files.map((f) => f.fileId));
		if (sources.error) return false;
		const byId = new Map(
			((sources.data ?? []) as { id: string; bucket_id: string; storage_path: string }[]).map((
				s,
			) => [s.id, s]),
		);
		for (const file of files) {
			const target = sessionOriginalLocation(version.blueprint_id, version.id, file.fileId);
			const head = await fetchStoredObject(target.bucket, target.path, { method: "HEAD" });
			const exists = head.status === 200;
			if (head.body) await head.body.cancel();
			if (exists) continue;
			const source = byId.get(file.fileId);
			if (!source) return false;
			if (!await copyObject(source.bucket_id, source.storage_path, target.bucket, target.path)) {
				return false;
			}
		}
	}

	const stamp = await svc.schema("catalogue").rpc("mark_session_plan_version_ready", {
		p_version: version.id,
	});
	return !stamp.error;
}

/**
 * After a publish: copy every not-yet-ready session plan version of these listings. Read under the
 * seller's own session (the seller policy shows them their versions), copied as the service role. A
 * failure is logged, never thrown: the listing is already published, and the file route retries.
 */
export async function materialiseSessionsPublished(
	db: SupabaseClient,
	listingIds: readonly string[],
): Promise<void> {
	if (listingIds.length === 0) return;
	try {
		const listings = await db.schema("catalogue").from("listings")
			.select("service_blueprint_id").in("id", [...listingIds]);
		const blueprintIds = ((listings.data ?? []) as { service_blueprint_id: string | null }[])
			.flatMap((l) => l.service_blueprint_id ? [l.service_blueprint_id] : []);
		if (blueprintIds.length === 0) return;
		const pending = await db.schema("catalogue").from("session_plan_versions")
			.select("id").in("blueprint_id", blueprintIds).is("ready_at", null);
		for (const row of (pending.data ?? []) as { id: string }[]) {
			if (!await materialiseSessionVersion(row.id)) {
				console.error("[sessions:files] version not copied", row.id);
			}
		}
	} catch (error) {
		console.error("[sessions:files]", error instanceof Error ? error.message : error);
	}
}
// #endregion

// #region Read
/** The engagement a slug names, under the caller's JWT; `null` when it is not theirs to see. */
async function projectIdOf(db: SupabaseClient, slug: string): Promise<string | null | undefined> {
	const project = await db.schema("projects").from("projects").select("id").eq("slug", slug)
		.maybeSingle();
	if (project.error) return undefined;
	return (project.data as { id: string } | null)?.id ?? null;
}

/**
 * The caller's files on one session engagement (`projects.session_files`): an attendee's, or the
 * host's sittings to reveal. `files: null` for a stranger, an engagement with none, or the fixture world.
 */
export async function listSessionFiles(
	actor: ReadActor,
	slug: string,
): Promise<ServiceResult<{ files: SessionFiles | null }>> {
	if (!SLUG_RE.test(slug) || !isProjectsBackendLive() || !actor.accessToken) {
		return ok({ files: null });
	}
	try {
		const db = getUserClient(actor.accessToken);
		const projectId = await projectIdOf(db, slug);
		if (projectId === undefined) {
			return fail(502, { message: "This session's files couldn't be read just now." });
		}
		if (!projectId) return ok({ files: null });
		const { data, error } = await db.schema("projects").rpc("session_files", {
			p_project_id: projectId,
		});
		if (error) return fail(502, { message: "This session's files couldn't be read just now." });
		if (!data) return ok({ files: null });
		const parsed = SessionFilesSchema.safeParse(data);
		if (!parsed.success) {
			return fail(502, { message: "This session's files couldn't be read just now." });
		}
		return ok({ files: parsed.data });
	} catch {
		return fail(502, { message: "This session's files couldn't be read just now." });
	}
}
// #endregion

// #region Stream
const fileLimiter = new SlidingWindowLimiter({ max: 120, windowMs: 60_000 });

/** Only a fresh read spends the allowance: a resumed download's follow-up ranges do not. */
function countsTowardLimit(range: string | null): boolean {
	return range === null || /^\s*bytes\s*=\s*0\s*-/i.test(range);
}

/**
 * Stream one open file of a session engagement to a seat-holder. 404 for every refusal (a malformed
 * address, no session, a stranger, the host, a file outside their version, one its policy keeps shut,
 * one whose sitting was refunded); 429 past the per-identity window; 503 (with `retryAfterSeconds`)
 * while the version's copy lands or when storage cannot be reached.
 */
export async function streamSessionFile(
	actor: ReadActor,
	slug: string,
	fileId: string,
	request: DeliveryRequest,
): Promise<ServiceResult<StreamedAsset>> {
	if (!SLUG_RE.test(slug) || !isAssetId(fileId)) return fail(404, { message: NOT_FOUND });
	if (!isProjectsBackendLive() || !canReadLive(actor)) return fail(404, { message: NOT_FOUND });
	try {
		const db = getUserClient(actor.accessToken);
		const projectId = await projectIdOf(db, slug);
		if (projectId === undefined) return fail(503, { message: UNREACHABLE });
		if (!projectId) return fail(404, { message: NOT_FOUND });
		const gate = await db.schema("projects").rpc("session_file_location", {
			p_project_id: projectId,
			p_file_id: fileId,
		});
		if (gate.error) return fail(503, { message: UNREACHABLE });
		const parsed = gate.data ? SessionFileLocationSchema.safeParse(gate.data) : null;
		if (!parsed?.success) return fail(404, { message: NOT_FOUND });
		const location: SessionFileLocation = parsed.data;

		if (countsTowardLimit(request.range)) {
			const decision = fileLimiter.take(`s:${actor.userId}`);
			if (!decision.allowed) {
				return fail(429, {
					message: "Too many downloads just now. Try again shortly.",
					details: { retryAt: new Date(Date.now() + decision.retryAfterMs).toISOString() },
				});
			}
		}
		if (!location.ready && !await materialiseSessionVersion(location.versionId)) {
			return fail(503, {
				message: PREPARING,
				details: { retryAfterSeconds: PREPARING_RETRY_SECONDS },
			});
		}

		const target = sessionOriginalLocation(
			location.blueprintId,
			location.versionId,
			location.file.fileId,
		);
		const upstream = await fetchStoredObject(target.bucket, target.path, {
			method: request.method,
			range: request.range,
			ifRange: request.ifRange,
			ifNoneMatch: request.ifNoneMatch,
			ifModifiedSince: request.ifModifiedSince,
			signal: request.signal,
		});
		return settleDelivery(upstream, location.file, request, () => {});
	} catch (error) {
		if (!request.signal.aborted) {
			console.error("[sessions:files]", error instanceof Error ? error.message : error);
		}
		return fail(503, { message: UNREACHABLE });
	}
}
// #endregion

// #region Reveal
/**
 * The host's Reveal now on one sitting (`projects.reveal_session_files`, Decision #638 (2)): every
 * Manual file at that sitting opens to its attendees, who are told once. A second press is `already`.
 */
export async function revealSittingFiles(
	actor: ReadActor,
	eventId: string,
): Promise<ServiceResult<RevealSessionFilesResult>> {
	if (!isProjectsBackendLive()) {
		return fail(503, { message: "Revealing files needs the live database." });
	}
	if (!actor.accessToken) return fail(401, { message: "Sign in to continue." });
	const { data, error } = await getUserClient(actor.accessToken).schema("projects").rpc(
		"reveal_session_files",
		{
			p_event_id: eventId,
		},
	);
	if (error) {
		const message = error.message ?? "Those files couldn't be revealed just now.";
		switch (error.code) {
			case "42501":
				return fail(403, { message });
			case "P0002":
				return fail(404, { message });
			case "22023":
				return fail(422, { message });
			default:
				return fail(502, { message: "Those files couldn't be revealed just now." });
		}
	}
	const row = data as Record<string, unknown> | null;
	const parsed = RevealSessionFilesResultSchema.safeParse({
		eventId: row?.event_id,
		already: row?.already,
		notified: row?.notified,
		files: row?.files,
		revealedAt: row?.revealed_at,
	});
	if (!parsed.success) {
		return fail(502, { message: "The files were revealed, but the answer couldn't be read." });
	}
	const { already, notified } = parsed.data;
	return ok(parsed.data, {
		message: already
			? "These files were already revealed."
			: notified === 1
			? "Revealed. Your attendee has been told."
			: notified > 1
			? `Revealed. ${notified} attendees have been told.`
			: "Revealed.",
	});
}
// #endregion
