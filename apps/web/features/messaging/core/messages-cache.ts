import { type CacheEntry, invalidateCache, readCache, writeCache } from "@web/utils/query-cache.ts";
import type { ConversationListPage } from "../types/messaging-types.ts";

/**
 * messages-cache — `/messages`' slice of the client query cache (`query-cache.ts`).
 *
 * One entry per conversation-list QUERY (the server facets: search, role, unread, the relation and
 * id refinements — never the folder, view or sort, which partition the same answer client-side), so
 * a query the reader has seen in this tab paints in the first frame and is re-read behind the rows.
 * Thread message bodies are never cached here: a thread is server-painted and long-polled.
 *
 * Messaging is live, so the entries are short-lived ({@link CONVERSATION_LIST_TTL_MS}) and every
 * answer the islands receive — a refine, the lane's background refresh, a `304` that confirms the
 * rows — writes through. Every messaging write (`api.ts`) drops the slice and moves the
 * {@link messagesCacheEpoch}, so a read that was already in flight when the write landed cannot
 * write its pre-write answer back.
 */

// #region Keys
/** Every `/messages` entry starts with this; writes invalidate by it. */
export const MESSAGES_CACHE_PREFIX = "messages:";

/**
 * How long a conversation list is painted without a background re-read. Shorter than the lane's 30s
 * refresh, so a return visit always paints at once and then confirms within one round trip.
 */
export const CONVERSATION_LIST_TTL_MS = 10_000;

/** Order two `[name, value]` pairs by name, then value. */
function byNameThenValue(a: [string, string], b: [string, string]): number {
	if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
	if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
	return 0;
}

/**
 * The entry key for a conversation-list read, from its serialised query string (the one the request
 * itself sends). The pairs are put in a canonical order, so the same facets picked in a different
 * order share one entry, while every facet the server reads stays part of the key.
 */
export function conversationListKey(query: string): string {
	const pairs = [...new URLSearchParams(query)].sort(byNameThenValue);
	const canonical = new URLSearchParams(pairs).toString();
	return `${MESSAGES_CACHE_PREFIX}conversations?${canonical}`;
}
// #endregion

// #region Epoch + invalidation
let epoch = 0;
const inFlight = new Map<string, Promise<unknown>>();

/** The invalidation count for this page: capture it when a read starts, hand it to the write. */
export function messagesCacheEpoch(): number {
	return epoch;
}

/**
 * Drop every `/messages` entry, forget the reads in flight, and move the epoch — called after every
 * messaging write, because a send, a folder move, a mute, a delete or a read mark changes which
 * conversations a list holds, their order, or what a row says.
 */
export function invalidateMessagesCache(): void {
	epoch += 1;
	inFlight.clear();
	invalidateCache(MESSAGES_CACHE_PREFIX);
}
// #endregion

// #region Conversation lists
/** The cached answer for a conversation-list key: fresh, stale (paint, then re-read), or a miss. */
export function recallConversationList(key: string): CacheEntry<ConversationListPage> | null {
	return readCache<ConversationListPage>(key);
}

/**
 * Write a conversation-list answer through, unless a messaging write landed since the read began
 * (`since` is the {@link messagesCacheEpoch} captured when it started). Resolves whether it wrote.
 */
export function rememberConversationList(
	key: string,
	page: ConversationListPage,
	since: number,
): boolean {
	if (since !== epoch) return false;
	writeCache(key, page, CONVERSATION_LIST_TTL_MS);
	return true;
}

/**
 * Share one read per key while it is in flight: the lane and the phone body both hydrate on the
 * `/messages` root and both restore the same saved query, so the second asks once, not twice. A
 * rejection reaches every caller and is never cached; an invalidation forgets the shared read, so the
 * next caller starts a fresh one.
 */
export function shareRead<T>(key: string, start: () => Promise<T>): Promise<T> {
	const running = inFlight.get(key) as Promise<T> | undefined;
	if (running) return running;
	const task: Promise<T> = start().finally(() => {
		if (inFlight.get(key) === task) inFlight.delete(key);
	});
	inFlight.set(key, task);
	return task;
}
// #endregion
