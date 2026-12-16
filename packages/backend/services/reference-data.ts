import type { SupabaseClient } from "supabaseClient";
import { cachedGlobal, cacheVersionTag } from "../core/kv.ts";
import { getUserClient } from "../core/supabase.ts";

/**
 * reference-data — the platform's reference tables in their Q11 tier (D-24; Decision #341, ruling
 * E1 Q11): read once an hour, not once per call, through `cachedGlobal` (memory → the shared store → the
 * database; one read per key however many requests wait on it).
 *
 * ## Which tables, and why each may be shared
 *
 * A table is held here only when its answer does not vary by viewer, which is read off its RLS
 * policies (`00002016`, `00002019`) and grants (`00002520`):
 *
 * - `security.platform_params` — "Read platform params", `SELECT TO authenticated USING (true)`.
 * - `org.standing_levels` — "Read standing ladder", `SELECT TO authenticated USING (true)`.
 * - `finance.standing_commission_tiers` — "Read commission tiers", `SELECT TO authenticated USING (true)`.
 * - `finance.plans` — "Read public plans", `USING (is_public OR security.is_admin())`: the TABLE varies
 *   (an admin also sees unlisted plans), so only a read filtered to `is_public = true` is held — every
 *   viewer's answer to that read is the same rows.
 *
 * Every one is granted to `authenticated` only, never to `anon`, so {@link cachedReference} takes the
 * caller's access token and reads under it: a guest has no token and never reaches a held answer. A
 * table whose answer varies by viewer stays uncached. `org.entity_standing` and
 * `finance.subscriptions` are per subject and are not reference data.
 *
 * ## Invalidation
 *
 * Every key carries the `reference` version ({@link REFERENCE_VERSION}, Decision #339, ruling N2): a
 * service that writes one of these tables bumps it after its write commits (`bumpCacheVersion`), and
 * every isolate re-reads within a second. No service writes them today — the seed and the SQL console
 * do — so the hour's TTL is the guarantee.
 */

// #region Tier
/** How long a reference answer is held: Q11's hour. */
export const REFERENCE_TTL_MS = 60 * 60_000;

/** The reference version scope (`["cache","v","reference"]`), for a writer to bump. */
export const REFERENCE_VERSION: readonly string[] = ["reference"];

/** The client a reference read runs under — the caller's own, or a test's fake. */
let clientOf: (accessToken: string) => SupabaseClient = getUserClient;

/**
 * Read a reference table through the tier, under `name` (its schema, table and any filter that
 * narrows the answer, e.g. a plan audience). `fetch` reads it with the caller's own client and
 * rejects on an error; a rejection reaches only the waiting callers and is never stored. Only for a
 * table listed above, whose answer is the same for every signed-in viewer.
 */
export async function cachedReference<T>(
	accessToken: string,
	name: readonly string[],
	fetch: (db: SupabaseClient) => Promise<T>,
): Promise<T> {
	const key = ["reference", ...name, await cacheVersionTag(REFERENCE_VERSION)];
	return await cachedGlobal(key, REFERENCE_TTL_MS, () => fetch(clientOf(accessToken)));
}
// #endregion

// #region Platform params
/**
 * The values of `keys` in `security.platform_params` (a key with no row is absent). The whole table
 * is held as one entry (125 rows, about 6 KB as text), so every caller shares one read an hour.
 */
export async function platformParams(
	accessToken: string,
	keys: readonly string[],
): Promise<Record<string, unknown>> {
	const all = await cachedReference(accessToken, ["security", "platform_params"], async (db) => {
		const { data, error } = await db.schema("security").from("platform_params").select(
			"key, value",
		);
		if (error) throw new Error(`security.platform_params read failed: ${error.message}`);
		const out: Record<string, unknown> = {};
		for (const row of (data ?? []) as { key: string; value: unknown }[]) out[row.key] = row.value;
		return out;
	});
	const picked: Record<string, unknown> = {};
	for (const key of keys) if (Object.hasOwn(all, key)) picked[key] = all[key];
	return picked;
}
// #endregion

// #region Testing
/** Swap the client a reference read runs under (`null` restores the caller's own). Tests only. */
export function setReferenceClientForTesting(
	make: ((accessToken: string) => SupabaseClient) | null,
): void {
	clientOf = make ?? getUserClient;
}
// #endregion
