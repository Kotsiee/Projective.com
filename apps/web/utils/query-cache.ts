import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { SessionKeys } from "@web/utils/storage-keys.ts";

/**
 * query-cache — the stale-while-revalidate client cache for data an island reads from `/api/*`.
 *
 * Projective is a multi-page app (Decision #672): every navigation is a full server render, so an
 * island's in-memory state dies with the page. This cache is what lets a surface the reader has
 * already seen in this tab paint its last answer the moment it revives — `0ms`, no skeleton — and
 * revalidate behind it, while a surface it has never seen paints a geometry-matched skeleton.
 *
 * **Storage.** An in-memory `Map` for the page, backed by `sessionStorage` (one key per entry under
 * {@link SessionKeys.QUERY_CACHE}), so it lives exactly as long as the tab. Entries over
 * {@link MAX_ENTRY_CHARS} stay in memory only; past {@link MAX_ENTRIES} the oldest are evicted; past
 * {@link MAX_AGE_MS} an entry is dropped rather than painted.
 *
 * **Scope.** Every entry belongs to one scope: a hash of the signed-in user AND the acting context
 * (`<html data-cache-scope>`, written by `_app.tsx` from {@link cacheScopeOf}), or `guest`. The first
 * read on a page whose scope differs from the stored one purges every entry, so switching account or
 * acting context can never paint another scope's data; {@link clearQueryCache} empties it on sign-out.
 *
 * **Server.** Every function is inert where there is no `document`. Deno exposes a PROCESS-wide
 * `sessionStorage` on the server, shared by every request, so touching it during SSR would leak one
 * reader's data into another's page. A server render therefore always sees a miss.
 *
 * **Never cache a refusal.** A fetcher signals failure by throwing; only a resolved value is written.
 */

// #region Tunables
/** How long an entry counts as fresh when the caller names no TTL. */
export const DEFAULT_TTL_MS = 30_000;
/** The age past which an entry is dropped instead of painted, whatever its TTL. */
export const MAX_AGE_MS = 30 * 60_000;
/** Entries kept in `sessionStorage` per scope; the oldest go first. */
export const MAX_ENTRIES = 48;
/** An entry larger than this (serialised characters) is kept in memory only. */
export const MAX_ENTRY_CHARS = 250_000;
/** The scope of a signed-out reader. */
export const GUEST_SCOPE = "guest";
// #endregion

// #region Scope
/** FNV-1a (32-bit) in base 36 — a short, stable partition key, not a security boundary. */
function fnv1a(input: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < input.length; i++) {
		h ^= input.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(36);
}

/**
 * The cache scope for a reader: `guest`, or a hash of the user and the acting context. Pure, so the
 * server can write it onto `<html>` and a test can pin it.
 */
export function cacheScopeOf(
	context:
		| { userId?: string | null; contextType: string; contextId?: string | null }
		| null
		| undefined,
): string {
	if (!context?.userId) return GUEST_SCOPE;
	return `u${fnv1a(`${context.userId}|${context.contextType}:${context.contextId ?? "self"}`)}`;
}

/** The scope the page was rendered for, read from `<html data-cache-scope>`. */
function pageScope(): string {
	try {
		return globalThis.document?.documentElement?.dataset?.cacheScope || GUEST_SCOPE;
	} catch {
		return GUEST_SCOPE;
	}
}
// #endregion

// #region Store
interface StoredEntry {
	v: 1;
	at: number;
	ttl: number;
	data: unknown;
}

/** A cache hit: the data, when it was written, and whether it is past its TTL. */
export interface CacheEntry<T> {
	data: T;
	at: number;
	stale: boolean;
}

const PREFIX = SessionKeys.QUERY_CACHE;
const SCOPE_KEY = `${PREFIX}:scope`;
const memory = new Map<string, StoredEntry>();
let activeScope: string | null = null;

/** Whether this is a browser page (never the server's process-wide storage). */
function inBrowser(): boolean {
	return typeof document !== "undefined";
}

function storage(): Storage | null {
	if (!inBrowser()) return null;
	try {
		return globalThis.sessionStorage ?? null;
	} catch {
		return null;
	}
}

const entryKey = (scope: string, key: string) => `${PREFIX}:${scope}:${key}`;
const indexKey = (scope: string) => `${PREFIX}:${scope}:#`;

function readIndex(store: Storage, scope: string): Record<string, number> {
	try {
		const parsed = JSON.parse(store.getItem(indexKey(scope)) ?? "{}");
		return parsed && typeof parsed === "object" ? parsed as Record<string, number> : {};
	} catch {
		return {};
	}
}

function writeIndex(store: Storage, scope: string, index: Record<string, number>): void {
	try {
		store.setItem(indexKey(scope), JSON.stringify(index));
	} catch {
		// non-fatal: the next write rebuilds it
	}
}

/** Remove every stored key under the prefix — any scope — and the page's memory. */
function purgeAll(store: Storage | null): void {
	memory.clear();
	if (!store) return;
	try {
		const doomed: string[] = [];
		for (let i = 0; i < store.length; i++) {
			const k = store.key(i);
			if (k && k.startsWith(`${PREFIX}:`)) doomed.push(k);
		}
		for (const k of doomed) store.removeItem(k);
	} catch {
		// storage unavailable — memory is already clear
	}
}

/**
 * The scope entries are read and written under, after purging a previous scope's entries. Resolved
 * once per page; `null` on the server.
 */
function ensureScope(): string | null {
	if (!inBrowser()) return null;
	const scope = pageScope();
	if (activeScope === scope) return scope;
	const store = storage();
	let stored: string | null = null;
	try {
		stored = store?.getItem(SCOPE_KEY) ?? null;
	} catch {
		stored = null;
	}
	if (stored !== scope) {
		purgeAll(store);
		try {
			store?.setItem(SCOPE_KEY, scope);
		} catch {
			// non-fatal
		}
	}
	activeScope = scope;
	return scope;
}

function removeEntry(store: Storage | null, scope: string, key: string): void {
	memory.delete(`${scope}:${key}`);
	if (!store) return;
	try {
		store.removeItem(entryKey(scope, key));
		const index = readIndex(store, scope);
		if (key in index) {
			delete index[key];
			writeIndex(store, scope, index);
		}
	} catch {
		// non-fatal
	}
}

function isEntry(value: unknown): value is StoredEntry {
	if (!value || typeof value !== "object") return false;
	const e = value as Partial<StoredEntry>;
	return e.v === 1 && typeof e.at === "number" && typeof e.ttl === "number" && "data" in e;
}

/**
 * Read an entry: from the page's memory, else from `sessionStorage`. `null` on a miss, on the server,
 * and for an entry older than {@link MAX_AGE_MS} (which is removed).
 */
export function readCache<T>(key: string, now: number = Date.now()): CacheEntry<T> | null {
	const scope = ensureScope();
	if (scope === null) return null;
	const store = storage();
	let entry = memory.get(`${scope}:${key}`);
	if (!entry && store) {
		try {
			const raw = store.getItem(entryKey(scope, key));
			const parsed = raw ? JSON.parse(raw) : null;
			if (isEntry(parsed)) {
				entry = parsed;
				memory.set(`${scope}:${key}`, parsed);
			}
		} catch {
			entry = undefined;
		}
	}
	if (!entry) return null;
	const age = now - entry.at;
	if (age > MAX_AGE_MS || age < 0) {
		removeEntry(store, scope, key);
		return null;
	}
	return { data: entry.data as T, at: entry.at, stale: age >= entry.ttl };
}

/**
 * Write an entry, fresh for `ttlMs`. Kept in memory always; persisted to `sessionStorage` when it fits
 * {@link MAX_ENTRY_CHARS}, evicting the oldest past {@link MAX_ENTRIES} (and once more on a full store).
 */
export function writeCache<T>(
	key: string,
	data: T,
	ttlMs: number = DEFAULT_TTL_MS,
	now: number = Date.now(),
): void {
	const scope = ensureScope();
	if (scope === null) return;
	const entry: StoredEntry = { v: 1, at: now, ttl: ttlMs, data };
	memory.set(`${scope}:${key}`, entry);
	const store = storage();
	if (!store) return;
	let json: string;
	try {
		json = JSON.stringify(entry);
	} catch {
		return; // not serialisable — memory only
	}
	if (json.length > MAX_ENTRY_CHARS) {
		removeEntry(store, scope, key);
		memory.set(`${scope}:${key}`, entry);
		return;
	}
	const index = readIndex(store, scope);
	index[key] = now;
	const ordered = Object.entries(index).sort((a, b) => a[1] - b[1]);
	while (ordered.length > MAX_ENTRIES) {
		const [oldest] = ordered.shift()!;
		delete index[oldest];
		try {
			store.removeItem(entryKey(scope, oldest));
		} catch {
			// non-fatal
		}
	}
	const persist = () => {
		store.setItem(entryKey(scope, key), json);
		writeIndex(store, scope, index);
	};
	try {
		persist();
	} catch {
		// Full: drop the older half of this scope's entries and try once more.
		for (const [k] of ordered.slice(0, Math.ceil(ordered.length / 2))) {
			if (k === key) continue;
			delete index[k];
			try {
				store.removeItem(entryKey(scope, k));
			} catch {
				// non-fatal
			}
		}
		try {
			persist();
		} catch {
			// still full — the entry lives in memory for this page
		}
	}
}

/** Drop every entry of the current scope whose key starts with `prefix` (`""` drops them all). */
export function invalidateCache(prefix: string): void {
	const scope = ensureScope();
	if (scope === null) return;
	for (const k of [...memory.keys()]) {
		if (k.startsWith(`${scope}:${prefix}`)) memory.delete(k);
	}
	const store = storage();
	if (!store) return;
	const index = readIndex(store, scope);
	for (const key of Object.keys(index)) {
		if (key.startsWith(prefix)) removeEntry(store, scope, key);
	}
}

/**
 * Empty the whole cache — every scope — and the shell identity snapshot. Called on sign-out, so the
 * next person at this tab inherits nothing.
 */
export function clearQueryCache(): void {
	const store = storage();
	purgeAll(store);
	activeScope = null;
	try {
		store?.removeItem(SessionKeys.SHELL_USER);
	} catch {
		// non-fatal
	}
}
// #endregion

// #region Prefetch
const inFlight = new Map<string, Promise<unknown>>();

/**
 * Warm an entry before it is needed (a hovered link, a focused tab): fetch and write it unless a fresh
 * entry is already held or the same key is already on its way. Failures are swallowed — a prefetch
 * that cannot be made is simply a later miss.
 */
export function prefetchQuery<T>(
	key: string,
	fetcher: (signal: AbortSignal) => Promise<T>,
	ttlMs: number = DEFAULT_TTL_MS,
): Promise<void> {
	if (!inBrowser()) return Promise.resolve();
	const hit = readCache<T>(key);
	if (hit && !hit.stale) return Promise.resolve();
	const running = inFlight.get(key);
	if (running) return running.then(() => undefined, () => undefined);
	const task = fetcher(new AbortController().signal)
		.then((data) => writeCache(key, data, ttlMs))
		.finally(() => inFlight.delete(key));
	inFlight.set(key, task);
	return task.then(() => undefined, () => undefined);
}
// #endregion

// #region Hook
/** Options for {@link useCachedQuery}. */
export interface CachedQueryOptions<T> {
	/** The entry's key — include every input the answer depends on. `null` disables the query. */
	key: string | null;
	/** What the server already resolved for this key; hydrates immediately and refreshes the entry. */
	initialData?: T;
	/** Reads the answer. Throw (or reject) to signal failure — a failure is never cached. */
	fetcher: (signal: AbortSignal) => Promise<T>;
	/** How long an answer counts as fresh; a fresh hit is painted and not refetched. */
	ttlMs?: number;
	/**
	 * On a key change with no entry for the new key, keep showing the previous key's data (marked
	 * stale) instead of falling back to the initial-loading state. Off by default: a different query
	 * usually deserves a skeleton, not the last one's rows.
	 */
	keepPreviousData?: boolean;
}

/** What {@link useCachedQuery} answers, re-read on every render. */
export interface CachedQuery<T> {
	/** The answer to paint: the server's, the cache's, or the latest fetch's; `undefined` until any. */
	data: T | undefined;
	/** The painted data is from before the current revalidation (a stale hit, or a kept previous). */
	isStale: boolean;
	/** Nothing to paint yet — neither server data nor a cache entry. The ONLY case for a skeleton. */
	isInitialLoading: boolean;
	/** A request for the current key is in flight (initial or background). */
	isFetching: boolean;
	/** The last failure for the current key; cleared by the next success. */
	error: unknown;
	/** Fetch the current key again, painting nothing new until it answers. */
	refetch: () => Promise<void>;
	/** Replace the current key's data (an optimistic write) and refresh its entry. */
	mutate: (data: T) => void;
}

interface QueryState<T> {
	key: string | null;
	data: T | undefined;
	stale: boolean;
	fetching: boolean;
	error: unknown;
	/** The data came from the server render: write it through, do not refetch. */
	fromServer: boolean;
	/** The mount/key-change effect should fetch. */
	needsFetch: boolean;
}

/**
 * Stale-while-revalidate for one keyed read.
 *
 * 1. `initialData` from the server → painted at once and written to the cache; not refetched.
 * 2. Else a cache entry → painted SYNCHRONOUSLY in the first client render (`0ms`); a stale one is
 *    revalidated in the background with no skeleton and no blanking, a fresh one is not.
 * 3. Else → `isInitialLoading` until the first answer: the one state that renders a skeleton.
 *
 * A key change re-runs the same decision for the new key. Signal-driven: the component subscribes
 * through an internal version signal, so no `useState` is involved. A server render always takes
 * case 1 or 3 (the cache is inert there), and the revived first render takes case 2 when it can.
 */
export function useCachedQuery<T>(options: CachedQueryOptions<T>): CachedQuery<T> {
	const { key, initialData, ttlMs = DEFAULT_TTL_MS, keepPreviousData = false } = options;
	const version = useSignal(0);
	// Subscribes this component: every bump re-renders it with the ref's new state.
	void version.value;
	const fetcherRef = useRef(options.fetcher);
	fetcherRef.current = options.fetcher;
	const abortRef = useRef<AbortController | null>(null);
	const stateRef = useRef<QueryState<T> | null>(null);

	if (stateRef.current === null || stateRef.current.key !== key) {
		const previous = stateRef.current;
		const first = previous === null;
		let data: T | undefined;
		let stale = false;
		let fromServer = false;
		if (first && initialData !== undefined) {
			data = initialData;
			fromServer = true;
		} else if (key !== null) {
			const hit = readCache<T>(key);
			if (hit) {
				data = hit.data;
				stale = hit.stale;
			}
		}
		let kept = false;
		if (data === undefined && keepPreviousData && previous?.data !== undefined) {
			data = previous.data;
			kept = true;
		}
		stateRef.current = {
			key,
			data,
			stale: stale || kept,
			fetching: false,
			error: null,
			fromServer,
			needsFetch: key !== null && !fromServer && (data === undefined || stale || kept),
		};
	}

	const bump = () => {
		version.value = version.peek() + 1;
	};

	const run = async (forKey: string): Promise<void> => {
		abortRef.current?.abort();
		const controller = new AbortController();
		abortRef.current = controller;
		const current = stateRef.current;
		if (!current || current.key !== forKey) return;
		stateRef.current = { ...current, fetching: true };
		bump();
		try {
			const data = await fetcherRef.current(controller.signal);
			if (controller.signal.aborted || stateRef.current?.key !== forKey) return;
			writeCache(forKey, data, ttlMs);
			stateRef.current = {
				...stateRef.current,
				data,
				stale: false,
				fetching: false,
				error: null,
				needsFetch: false,
			};
		} catch (error) {
			if (controller.signal.aborted || stateRef.current?.key !== forKey) return;
			stateRef.current = { ...stateRef.current, fetching: false, error };
		}
		bump();
	};

	useEffect(() => {
		const current = stateRef.current;
		if (!current || key === null) return;
		if (current.fromServer && current.data !== undefined) {
			writeCache(key, current.data, ttlMs);
		} else if (current.needsFetch) {
			void run(key);
		}
		return () => abortRef.current?.abort();
	}, [key]);

	const state = stateRef.current;
	return {
		data: state.data,
		isStale: state.stale,
		isInitialLoading: state.data === undefined && state.key !== null && state.error === null,
		isFetching: state.fetching,
		error: state.error,
		refetch: () => (key === null ? Promise.resolve() : run(key)),
		mutate: (data: T) => {
			if (key === null || stateRef.current?.key !== key) return;
			writeCache(key, data, ttlMs);
			stateRef.current = { ...stateRef.current, data, stale: false, error: null };
			bump();
		},
	};
}
// #endregion
