import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { getServiceClient, mocksForcedResult } from "../../core/supabase.ts";
import { removeObjects } from "../../core/storage-signed.ts";
import { isBearerAuthorised } from "../../core/bearer.ts";
import { serverEnv } from "../../core/env.ts";

/**
 * upload-sweep — uploads that never finished leave quarantine (T&S SN2, SEC V6; CAS F15).
 *
 * The hourly `files-upload-sweep` job (`00005060`) finds rows still in `quarantine` that stopped:
 * `pending_upload` declared more than `upload_pending_max_hours` ago (the browser went away, or the
 * scan could not run and nobody retried), and `scanning` claimed more than
 * `upload_scanning_max_minutes` ago (the server died mid-admission). Each is marked `error`, which
 * releases its quota reservation (an in-flight upload counts at its declared size), and its quarantine
 * object is deleted. The row is kept. Rows are marked first, each only while it is still in the state
 * it was found in, and only the objects of rows actually marked are deleted, so an upload a person is
 * finishing at that moment is never touched. Deleting an object already gone is not an error.
 *
 * Soft-deleted items are PROJECTS FL1's purge (`files-soft-delete-purge`, #564); this sweep reads only
 * the processing state, so a stale declaration that was also soft-deleted loses its object here and
 * the purge stamps its row later.
 */

// #region Types
/** One stale upload the sweep found. */
export interface StaleUpload {
	id: string;
	storage_path: string;
	status: "pending_upload" | "scanning";
}

/** What one run did. */
export interface UploadSweepRun {
	/** Rows marked `error`. */
	swept: number;
	/** Rows put back because Storage would not delete their objects: the next run tries them again. */
	retried: number;
}

/** The run's seams; the live service by default. */
export interface UploadSweepDeps {
	dials: () => Promise<{ pendingHours: number; scanningMinutes: number }>;
	listStale: (
		pendingBefore: string,
		scanningBefore: string,
		limit: number,
	) => Promise<StaleUpload[]>;
	/** Mark rows `error` while still in `from`; answers the ids it marked. */
	markError: (ids: string[], from: StaleUpload["status"]) => Promise<string[]>;
	/** Put rows back to `to` (they were marked `error` this run and Storage refused their objects). */
	restore: (ids: string[], to: StaleUpload["status"]) => Promise<void>;
	remove: (bucket: string, paths: readonly string[]) => Promise<boolean>;
	now: () => Date;
}
// #endregion

// #region Dials
/** The platform params (`00005001`) and their defaults. */
export const UPLOAD_PENDING_MAX_HOURS_PARAM = "upload_pending_max_hours";
export const UPLOAD_SCANNING_MAX_MINUTES_PARAM = "upload_scanning_max_minutes";
export const DEFAULT_UPLOAD_PENDING_MAX_HOURS = 24;
export const DEFAULT_UPLOAD_SCANNING_MAX_MINUTES = 30;

/** Rows per run by default, and at most. */
export const DEFAULT_UPLOAD_SWEEP_LIMIT = 200;
export const MAX_UPLOAD_SWEEP_LIMIT = 1000;

function positive(value: unknown, fallback: number): number {
	const n = Number(value);
	return Number.isInteger(n) && n > 0 ? n : fallback;
}
// #endregion

// #region Live seams
const LIVE: UploadSweepDeps = {
	dials: async () => {
		const { data } = await getServiceClient().schema("security").from("platform_params")
			.select("key, value").in("key", [
				UPLOAD_PENDING_MAX_HOURS_PARAM,
				UPLOAD_SCANNING_MAX_MINUTES_PARAM,
			]);
		const value = (key: string) => (data ?? []).find((row) => row.key === key)?.value;
		return {
			pendingHours: positive(
				value(UPLOAD_PENDING_MAX_HOURS_PARAM),
				DEFAULT_UPLOAD_PENDING_MAX_HOURS,
			),
			scanningMinutes: positive(
				value(UPLOAD_SCANNING_MAX_MINUTES_PARAM),
				DEFAULT_UPLOAD_SCANNING_MAX_MINUTES,
			),
		};
	},
	listStale: async (pendingBefore, scanningBefore, limit) => {
		const { data, error } = await getServiceClient().schema("files").from("items")
			.select("id, storage_path, status")
			.eq("bucket_id", "quarantine")
			.or(
				`and(status.eq.pending_upload,created_at.lt.${pendingBefore}),` +
					`and(status.eq.scanning,updated_at.lt.${scanningBefore})`,
			)
			.order("created_at", { ascending: true })
			.limit(limit);
		if (error) throw new Error(`files.items stale-upload list failed: ${error.message}`);
		return (data ?? []) as StaleUpload[];
	},
	markError: async (ids, from) => {
		if (ids.length === 0) return [];
		const { data, error } = await getServiceClient().schema("files").from("items")
			.update({ status: "error", updated_at: new Date().toISOString() })
			.in("id", ids).eq("status", from).eq("bucket_id", "quarantine").select("id");
		if (error) throw new Error(`files.items stale-upload mark failed: ${error.message}`);
		return ((data ?? []) as Array<{ id: string }>).map((r) => r.id);
	},
	restore: async (ids, to) => {
		if (ids.length === 0) return;
		const { error } = await getServiceClient().schema("files").from("items")
			.update({ status: to }).in("id", ids).eq("status", "error");
		if (error) console.error("[files:upload-sweep] restore failed", error.message);
	},
	remove: removeObjects,
	now: () => new Date(),
};
// #endregion

// #region Run
/** Whether a request carries the scheduler's bearer for this job (`FILES_CRON_SECRET`). */
export function isUploadSweepCronAuthorised(authorization: string | null): boolean {
	return isBearerAuthorised(authorization, serverEnv().filesCronSecret);
}

/** One sweep over at most `limit` stale uploads (clamped to 1–1000). */
export async function sweepStaleUploads(
	limit: number,
	deps: UploadSweepDeps = LIVE,
): Promise<ServiceResult<UploadSweepRun>> {
	const batch = Math.min(
		Math.max(Math.trunc(limit) || DEFAULT_UPLOAD_SWEEP_LIMIT, 1),
		MAX_UPLOAD_SWEEP_LIMIT,
	);
	try {
		const { pendingHours, scanningMinutes } = await deps.dials();
		const now = deps.now().getTime();
		const pendingBefore = new Date(now - pendingHours * 3_600_000).toISOString();
		const scanningBefore = new Date(now - scanningMinutes * 60_000).toISOString();
		const stale = await deps.listStale(pendingBefore, scanningBefore, batch);

		const marked = new Set<string>();
		for (const from of ["pending_upload", "scanning"] as const) {
			const ids = stale.filter((row) => row.status === from).map((row) => row.id);
			for (const id of await deps.markError(ids, from)) marked.add(id);
		}
		const swept = stale.filter((row) => marked.has(row.id));
		if (
			swept.length > 0 && !await deps.remove("quarantine", swept.map((row) => row.storage_path))
		) {
			// No object may be orphaned under an `error` row the next run would not look at again.
			console.error("[files:upload-sweep] Storage refused a removal", swept.length);
			for (const from of ["pending_upload", "scanning"] as const) {
				await deps.restore(swept.filter((row) => row.status === from).map((row) => row.id), from);
			}
			return ok({ swept: 0, retried: swept.length });
		}
		return ok({ swept: swept.length, retried: 0 });
	} catch (error) {
		const mocked = mocksForcedResult(error);
		if (mocked) return mocked;
		console.error("[files:upload-sweep]", error instanceof Error ? error.message : error);
		return fail(503, { message: "The upload sweep could not run." });
	}
}
// #endregion
