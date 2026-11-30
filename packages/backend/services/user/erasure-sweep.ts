import {
	ErasedObjectSchema,
	type ErasureLogRow,
	ErasureLogRowSchema,
	type ErasureSweepReport,
} from "@projective/types/org";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { getServiceClient } from "../../core/supabase.ts";
import { serverEnv } from "../../core/env.ts";
import { tombstoneBucketConfig, tombstonePut } from "./erasure-tombstone-bucket.ts";

/**
 * erasure-sweep — the scheduler's run of the erasures that have come due, and the deletion of the
 * stored bytes they let go (IDENTITY ERA1, Decision #616; Decision #336, ruling I1).
 *
 * `security.purge_due_account_deletions` runs every due erasure in SQL: an account erasure soft-deletes
 * the person's own files that nothing holds. SQL cannot delete a storage object, so the run then asks
 * `security.claim_erased_objects` for those files' objects (each original and its WebP tiers), deletes
 * them through the Storage API, and confirms each one: Storage reported it removed, or it is not there
 * any more. A file whose objects are not all confirmed is handed back with `files.release_purge`, and
 * the run stops claiming, so the next run tries it again. A failure never un-erases anything: the
 * rows were erased before their bytes were claimed.
 *
 * Last, the tombstones (IDENTITY ERA4, Decision #610 (B)): every completed erasure's PII-free row in
 * `security.erasure_log` that the external bucket has not confirmed is PUT there and confirmed
 * (`security.confirm_tombstones_exported`), so a copy survives a PITR restore. A refused PUT, or a
 * bucket left unset, keeps the tombstone for the next run; it never fails the erasures that already ran.
 */

// #region Limits
/** Files one claim takes. */
export const ERASED_FILES_PER_CLAIM = 200;
/** Claims one run makes at most, so a large erasure finishes over a few runs rather than one long one. */
export const MAX_CLAIMS_PER_RUN = 5;
/** Tombstones one run sends to the external bucket at most; the rest wait for the next run. */
export const TOMBSTONES_PER_RUN = 500;
// #endregion

// #region Seams
/** A database call's answer, as supabase-js gives it. */
export interface RpcAnswer<T> {
	data: T | null;
	error: { message: string } | null;
}

/** The run's seams: the three doors and the two Storage calls; the live service by default. */
export interface ErasureSweepDeps {
	/** Run every due erasure; answers how many completed. */
	purge: (limit: number) => Promise<RpcAnswer<unknown>>;
	/** Claim up to `limit` erased files' stored objects. */
	claim: (limit: number) => Promise<RpcAnswer<unknown>>;
	/** Delete objects from one bucket; the paths Storage reports removed, or `null` when it refused. */
	remove: (bucket: string, paths: readonly string[]) => Promise<string[] | null>;
	/** Whether one object is still stored; `null` when Storage cannot say. */
	exists: (bucket: string, path: string) => Promise<boolean | null>;
	/** Hand files back for the next run. */
	release: (itemIds: string[]) => Promise<RpcAnswer<unknown>>;
	/** The logged erasures the external bucket has not confirmed, oldest first. */
	claimTombstones: (limit: number) => Promise<RpcAnswer<unknown>>;
	/** The bucket's PUT of one tombstone, or `null` while the bucket is not configured. */
	tombstoneBucket: () => ((t: ErasureLogRow) => Promise<boolean>) | null;
	/** Record the tombstones the bucket accepted. */
	confirmTombstones: (rows: ErasureLogRow[]) => Promise<RpcAnswer<unknown>>;
}

const LIVE: ErasureSweepDeps = {
	purge: async (limit) => {
		const { data, error } = await getServiceClient().schema("security").rpc(
			"purge_due_account_deletions",
			{ p_limit: limit },
		);
		return { data, error };
	},
	claim: async (limit) => {
		const { data, error } = await getServiceClient().schema("security").rpc(
			"claim_erased_objects",
			{
				p_limit: limit,
			},
		);
		return { data, error };
	},
	remove: async (bucket, paths) => {
		const { data, error } = await getServiceClient().storage.from(bucket).remove([...paths]);
		return error ? null : (data ?? []).map((o) => o.name);
	},
	exists: async (bucket, path) => {
		const { data, error } = await getServiceClient().storage.from(bucket).exists(path);
		if (data === true) return true;
		if (!error) return false;
		const status = (error as { status?: number; statusCode?: string | number }).status ??
			Number((error as { statusCode?: string | number }).statusCode);
		return status === 400 || status === 404 ? false : null;
	},
	release: async (itemIds) => {
		const { data, error } = await getServiceClient().schema("files").rpc("release_purge", {
			p_item_ids: itemIds,
		});
		return { data, error };
	},
	claimTombstones: async (limit) => {
		const { data, error } = await getServiceClient().schema("security").rpc(
			"claim_unexported_tombstones",
			{ p_limit: limit },
		);
		return { data, error };
	},
	tombstoneBucket: () => {
		const config = tombstoneBucketConfig(serverEnv());
		return config ? tombstonePut(config) : null;
	},
	confirmTombstones: async (rows) => {
		const { data, error } = await getServiceClient().schema("security").rpc(
			"confirm_tombstones_exported",
			{ p_rows: rows },
		);
		return { data, error };
	},
};
// #endregion

// #region Run
/** One claim's objects, deleted and confirmed; answers the files confirmed gone and those that are not. */
async function removeAndConfirm(
	objects: ReadonlyArray<{ item_id: string; bucket_id: string; storage_path: string }>,
	deps: ErasureSweepDeps,
): Promise<{ purged: number; failed: string[] }> {
	const byBucket = new Map<string, Map<string, Set<string>>>();
	for (const o of objects) {
		const paths = byBucket.get(o.bucket_id) ?? new Map<string, Set<string>>();
		const items = paths.get(o.storage_path) ?? new Set<string>();
		items.add(o.item_id);
		paths.set(o.storage_path, items);
		byBucket.set(o.bucket_id, paths);
	}

	const failed = new Set<string>();
	for (const [bucket, paths] of byBucket) {
		const removed = await deps.remove(bucket, [...paths.keys()]);
		if (removed === null) {
			console.error("[erasure:sweep] Storage refused a removal", bucket, paths.size);
			for (const items of paths.values()) for (const id of items) failed.add(id);
			continue;
		}
		const gone = new Set(removed);
		for (const [path, items] of paths) {
			if (gone.has(path) || await deps.exists(bucket, path) === false) continue;
			for (const id of items) failed.add(id);
		}
	}

	const claimed = new Set(objects.map((o) => o.item_id));
	return { purged: claimed.size - failed.size, failed: [...failed] };
}

/**
 * Copy the unconfirmed tombstones to the external bucket, up to {@link TOMBSTONES_PER_RUN}. Never fails
 * the run: what is not confirmed stays pending and is sent again next time.
 */
async function exportTombstones(
	deps: ErasureSweepDeps,
): Promise<{ exported: number; pending: number }> {
	const claim = await deps.claimTombstones(TOMBSTONES_PER_RUN);
	if (claim.error) {
		console.error("[erasure:tombstone] claim", claim.error.message);
		return { exported: 0, pending: 0 };
	}
	const rows = ErasureLogRowSchema.array().safeParse(claim.data ?? []);
	if (!rows.success) {
		console.error("[erasure:tombstone] the claim answered unreadable rows");
		return { exported: 0, pending: 0 };
	}
	if (rows.data.length === 0) return { exported: 0, pending: 0 };

	const put = deps.tombstoneBucket();
	if (!put) {
		console.warn(
			`[erasure:tombstone] ERASURE_TOMBSTONE_BUCKET_URL is unset: ${rows.data.length} tombstone(s) wait for the off-database copy`,
		);
		return { exported: 0, pending: rows.data.length };
	}
	const accepted: ErasureLogRow[] = [];
	for (const row of rows.data) {
		if (await put(row)) accepted.push(row);
	}
	if (accepted.length === 0) return { exported: 0, pending: rows.data.length };
	const confirmed = await deps.confirmTombstones(accepted);
	if (confirmed.error) {
		// The objects are in the bucket; the next run PUTs the same bytes again and confirms them then.
		console.error("[erasure:tombstone] confirm", confirmed.error.message);
		return { exported: 0, pending: rows.data.length };
	}
	return { exported: accepted.length, pending: rows.data.length - accepted.length };
}

/**
 * One sweep: every due erasure (at most `limit`), then the stored bytes of every erased file, up to
 * {@link MAX_CLAIMS_PER_RUN} claims of {@link ERASED_FILES_PER_CLAIM}, then the tombstones' copy.
 */
export async function runErasureSweep(
	limit: number,
	deps: ErasureSweepDeps = LIVE,
): Promise<ServiceResult<ErasureSweepReport>> {
	const run = await deps.purge(limit);
	if (run.error) {
		console.error("[erasure:sweep] purge", run.error.message);
		return fail(503, { message: "The erasure sweep could not run." });
	}
	const completed = typeof run.data === "number" ? run.data : Number(run.data ?? 0);

	let purged = 0;
	let failed = 0;
	// A files failure still lets the tombstones go out: the erasures they record already ran.
	let filesFailure: ServiceResult<ErasureSweepReport> | null = null;
	for (let round = 0; round < MAX_CLAIMS_PER_RUN; round++) {
		const claim = await deps.claim(ERASED_FILES_PER_CLAIM);
		if (claim.error) {
			console.error("[erasure:sweep] claim", claim.error.message);
			filesFailure = fail(503, {
				message:
					"The erasures ran, but their files could not be claimed. The next run tries again.",
				details: { completed },
			});
			break;
		}
		const objects = ErasedObjectSchema.array().safeParse(claim.data ?? []);
		if (!objects.success) {
			filesFailure = fail(502, { message: "The server answered with an unreadable file claim." });
			break;
		}
		if (objects.data.length === 0) break;

		const outcome = await removeAndConfirm(objects.data, deps);
		purged += outcome.purged;
		failed += outcome.failed.length;
		if (outcome.failed.length > 0) {
			const released = await deps.release(outcome.failed);
			// A stamp left on a file whose bytes remain is a leak, never a loss: logged for the operator.
			if (released.error) console.error("[erasure:sweep] release", released.error.message);
			break;
		}
		if (new Set(objects.data.map((o) => o.item_id)).size < ERASED_FILES_PER_CLAIM) break;
	}

	const tombstones = await exportTombstones(deps);
	if (filesFailure) return filesFailure;
	return ok({ completed, files: { purged, failed }, tombstones });
}
// #endregion
