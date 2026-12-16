import { bumpCacheVersion, cacheVersionTag } from "../../core/kv.ts";

/**
 * chat-versions — the shared version scopes messaging bumps and reads (Decision #339, ruling N2; RED
 * D-22), over the shared primitive in `core/kv.ts`.
 *
 * Two kinds of scope, both bumped by the one send door after its insert commits:
 *
 *  - **A chat's own scope**, `["thread", key]`: a thread's `cht-` ref, or a project room's channel id
 *    (a fixture conversation's or room's own key on the fixture backend). The live-update long-poll
 *    (`GET /api/messaging/since`) holds an up-to-date request on it.
 *  - **A participant's inbox scope**, `["messaging", userId]`, for every participant the writer knows.
 *    Each viewer's inbox and conversation reads carry it in their cache key ({@link inboxVersionTag}),
 *    so a recipient's next read misses in every isolate within a second — not only the writer's
 *    tenant in the writer's isolate, which is all `invalidatePrefix` reaches.
 *
 * The store is an optimisation: without it nothing is bumped, every tag is `v0`, and the caches' 30 s TTL and
 * the poll's `Retry-After` carry the change instead.
 */

// #region Scopes
/** A version scope messaging bumps or reads. The catalogue's and the chrome's scopes sit beside it. */
export type MessagingVersionScope = readonly ["messaging", string] | readonly ["thread", string];

/** The viewer's inbox scope: every conversation read of theirs is keyed by it. */
export function inboxScope(userId: string): MessagingVersionScope {
	return ["messaging", userId];
}

/** A chat's own scope: a thread's `cht-` ref, or a room's channel id. */
export function chatScope(key: string): MessagingVersionScope {
	return ["thread", key];
}
// #endregion

// #region Bumps
/**
 * Bump a chat's scope and the inbox scope of each of `participantIds` (blank and repeated ids are
 * dropped), side by side. Resolves once every write settles; never rejects.
 */
export async function bumpChat(chatKey: string, participantIds: readonly string[]): Promise<void> {
	const people = [...new Set(participantIds)].filter((id) => id.length > 0);
	await Promise.all([
		bumpCacheVersion(chatScope(chatKey)),
		...people.map((id) => bumpCacheVersion(inboxScope(id))),
	]);
}
// #endregion

// #region Reads
/** How long a read waits on the store for the viewer's inbox version before it skips the cache. */
export const VERSION_WAIT_MS = 100;

/**
 * The viewer's inbox version as a cache-key component (`cacheVersionTag`), or `null` when the store has not
 * answered within {@link VERSION_WAIT_MS}: a slow store then costs that read its cache, never its
 * answer, and never serves an entry a bump may have outdated.
 */
export async function inboxVersionTag(userId: string): Promise<string | null> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			cacheVersionTag(inboxScope(userId)),
			new Promise<null>((resolve) => timer = setTimeout(() => resolve(null), VERSION_WAIT_MS)),
		]);
	} finally {
		clearTimeout(timer);
	}
}
// #endregion
