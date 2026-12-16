import { ArcCache } from "../../core/cache.ts";
import { bumpCacheVersion, cacheVersionTag } from "../../core/kv.ts";

/**
 * chrome-cache — the account chrome's one cached read per navigation (Decision #341, ruling E1;
 * audit D-08, DB-5).
 *
 * Every signed-in page asks for the same account chrome: the header's face, name and workspace
 * (`/api/user/me`) and the popover's ring, stamp and presence pip (`/api/user/setup`), and the first
 * byte's {@link ShellIdentity} composes both. `UserBackendService.chrome` reads them as one projection
 * through {@link chromeCache}, keyed by the reader's tenant (`cacheKey(tenantOf(actor), …)`) and by the
 * person's version tag ({@link chromeVersionTag}), so a navigation on a warm entry makes no Supabase
 * read at all.
 *
 * **Versions.** One scope per PERSON, `["chrome", userId]`, covering every context they act in: a
 * profile, preference, handle, presence or setup write is the person's own, and it changes the chrome
 * in each context. The writer bumps it after its write commits ({@link touchChrome}); its own isolate
 * re-keys at once, every other within a second (`kv.ts` `VERSION_CHECK_MS`). Without a store the version
 * is held in the isolate (`kv.ts`), and the TTL carries a change made elsewhere.
 *
 * **TTL is the guarantee.** The setup progress also reads facts other domains write (published
 * services, payouts, Discovery Score signals), which bump nothing here, so an entry lives
 * {@link CHROME_TTL_MS} at most.
 */

// #region Cache
/** How long a chrome projection may be served: the platform's read TTL (`READ_CACHE_TTL_MS`). */
export const CHROME_TTL_MS = 30_000;

/** Resident projections per isolate: one per signed-in reader and acting context in the window. */
const CHROME_MAX_ENTRIES = 2_048;

/** The chrome read cache, per isolate. A value is the projection `UserBackendService.chrome` builds. */
export let chromeCache = new ArcCache<unknown>({
	maxEntries: CHROME_MAX_ENTRIES,
	ttlMs: CHROME_TTL_MS,
});

/** Swap the cache for `cache` (a fresh isolate's, in a test), or a fresh one with `null`. Tests only. */
export function setChromeCacheForTesting(cache: ArcCache<unknown> | null): void {
	chromeCache = cache ?? new ArcCache<unknown>({
		maxEntries: CHROME_MAX_ENTRIES,
		ttlMs: CHROME_TTL_MS,
	});
}
// #endregion

// #region Versions
/** A person's chrome version scope: `["cache","v","chrome",<userId>]` in the store. */
export function chromeScope(userId: string): readonly string[] {
	return ["chrome", userId];
}

/** How long a chrome read waits on the store for the person's version before it skips the cache. */
export const VERSION_WAIT_MS = 100;

/**
 * The person's chrome version as a cache-key component (`cacheVersionTag`), or `null` when the store has
 * not answered within {@link VERSION_WAIT_MS}: a slow store then costs that read its cache, never its
 * answer, and never serves an entry a bump may have outdated.
 */
export async function chromeVersionTag(userId: string): Promise<string | null> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			cacheVersionTag(chromeScope(userId)),
			new Promise<null>((resolve) => timer = setTimeout(() => resolve(null), VERSION_WAIT_MS)),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/**
 * How long a write's answer waits on its bump. It normally settles in a few milliseconds; a slow store
 * costs the writer at most this, and the bump finishes behind the answer.
 */
const BUMP_WAIT_MS = 250;

/**
 * After a write to the person's own chrome has committed: drop this isolate's entries for them in
 * every context, and bump their version so every other isolate re-keys within a second. Waits on the store
 * for at most {@link BUMP_WAIT_MS}. Never rejects; a blank id does nothing.
 */
export async function touchChrome(userId: string | null | undefined): Promise<void> {
	if (!userId) return;
	chromeCache.deletePrefix(`${userId}\u0000`);
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([
			bumpCacheVersion(chromeScope(userId)).catch(() => {}),
			new Promise<void>((resolve) => timer = setTimeout(resolve, BUMP_WAIT_MS)),
		]);
	} finally {
		clearTimeout(timer);
	}
}
// #endregion
