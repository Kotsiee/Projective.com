import { ErasedObjectSchema, type ErasureSweepReport } from "@projective/types/org";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { getServiceClient } from "../../core/supabase.ts";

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
 */

// #region Limits
/** Files one claim takes. */
export const ERASED_FILES_PER_CLAIM = 200;
/** Claims one run makes at most, so a large erasure finishes over a few runs rather than one long one. */
export const MAX_CLAIMS_PER_RUN = 5;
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
 * One sweep: every due erasure (at most `limit`), then the stored bytes of every erased file, up to
 * {@link MAX_CLAIMS_PER_RUN} claims of {@link ERASED_FILES_PER_CLAIM}.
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
	for (let round = 0; round < MAX_CLAIMS_PER_RUN; round++) {
		const claim = await deps.claim(ERASED_FILES_PER_CLAIM);
		if (claim.error) {
			console.error("[erasure:sweep] claim", claim.error.message);
			return fail(503, {
				message:
					"The erasures ran, but their files could not be claimed. The next run tries again.",
				details: { completed },
			});
		}
		const objects = ErasedObjectSchema.array().safeParse(claim.data ?? []);
		if (!objects.success) {
			return fail(502, { message: "The server answered with an unreadable file claim." });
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
	return ok({ completed, files: { purged, failed } });
}
// #endregion
