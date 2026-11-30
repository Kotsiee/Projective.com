import { getUserClient } from "../../core/supabase.ts";

/**
 * declarations — how many uploads one person may have waiting to finish (T&S SN2, SEC V6; CAS F15).
 *
 * Every pipeline declares an upload as a `pending_upload` row in `quarantine` before the browser PUTs
 * the bytes, and the row counts against the storage quota at its declared size until it finishes. A
 * client that declares and never finishes would hold quota and quarantine objects indefinitely, so
 * the three init steps (`/files`, the media picker, `/contact`) refuse a new declaration while the
 * caller already has {@link UPLOAD_PENDING_MAX_PER_USER_PARAM} rows waiting (`pending_upload` or
 * `scanning`). The hourly `files-upload-sweep` clears the stale ones (`upload-sweep.ts`).
 */

/** The platform param that caps a person's unfinished uploads (`00005001`). */
export const UPLOAD_PENDING_MAX_PER_USER_PARAM = "upload_pending_max_per_user";

/** The cap when the param is missing or not a positive whole number. */
export const DEFAULT_UPLOAD_PENDING_MAX_PER_USER = 20;

/** The answer when the caller is at the cap. */
export const TOO_MANY_PENDING =
	"You have too many uploads still finishing. Wait for them to finish, then try again.";

/** The caller's unfinished uploads against the cap, read under their own session (RLS: their own rows). */
export async function declarationRoom(
	accessToken: string,
	userId: string,
): Promise<{ ok: true } | { ok: false; outstanding: number; cap: number }> {
	const db = getUserClient(accessToken);
	const [count, param] = await Promise.all([
		db.schema("files").from("items").select("id", { count: "exact", head: true })
			.eq("owner_user_id", userId).in("status", ["pending_upload", "scanning"]),
		db.schema("security").from("platform_params").select("value")
			.eq("key", UPLOAD_PENDING_MAX_PER_USER_PARAM).maybeSingle(),
	]);
	if (count.error) throw new Error(`files.items pending count failed: ${count.error.message}`);
	const raw = Number((param.data as { value?: unknown } | null)?.value);
	const cap = Number.isInteger(raw) && raw > 0 ? raw : DEFAULT_UPLOAD_PENDING_MAX_PER_USER;
	const outstanding = count.count ?? 0;
	return outstanding >= cap ? { ok: false, outstanding, cap } : { ok: true };
}
