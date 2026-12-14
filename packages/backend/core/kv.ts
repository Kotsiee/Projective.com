/**
 * kv.ts — the shared tier of the fat layer's cross-process caches: the one store handle,
 * `cachedGlobal` and the version keys (Decision #339 ruling N2; Decision #757).
 *
 * The shared tier is an optimisation everywhere it is used, never a dependency. {@link openSharedStore}
 * picks the store once per process and memoises it, success or failure: Valkey when
 * `SHARED_STORE_URL` names a server, else Deno KV where it opens (`--unstable-kv`, which
 * `deno task serve` passes), else nothing on Deno and the in-process store on Node. With no store each
 * caller degrades to its per-process memory cache, so a missing store never costs a syscall per
 * request. The store's contract is `shared-store.ts`.
 */

import { ArcCache, READ_CACHE_MAX_ENTRIES } from "./cache.ts";
import { serverEnv } from "./env.ts";
import {
	type SharedStore,
	sharedStoreTarget,
	type StoreKey,
	storeKeyId,
	type StoreWatch,
} from "./shared-store.ts";
import {
	type DenoKvHandle,
	denoKvStore,
	openDenoKvStore,
	runsOnDeno,
} from "./shared-store-deno-kv.ts";
import { memoryStore } from "./shared-store-memory.ts";

// #region Shared handle
/** The memoised open. `undefined` = not attempted yet; it then settles to a store or `null`. */
let shared: Promise<SharedStore | null> | undefined;

/**
 * Open the store this process should use, for `SHARED_STORE_URL`'s value `raw`. Never rejects.
 * {@link openSharedStore} calls it once per process; tests call it directly.
 *
 * - `SHARED_STORE_URL` names a Valkey server: the Valkey store, loaded by dynamic import only then.
 *   It connects in the background, and until it is up every read is a miss.
 * - Otherwise Deno KV, when it opens.
 * - Otherwise nothing on Deno (the `vite` dev server, a runtime without `--unstable-kv`), and the
 *   in-process store on Node.
 */
export async function connectSharedStore(raw: string | undefined): Promise<SharedStore | null> {
	const target = sharedStoreTarget(raw);
	if (target === "invalid") {
		console.warn(
			"[cache:store] SHARED_STORE_URL is not a redis:// or rediss:// URL; it is ignored.",
		);
	} else if (target) {
		try {
			const { valkeyStore } = await import("./shared-store-valkey.ts");
			return valkeyStore(target.url);
		} catch (error) {
			console.warn(
				"[cache:store] the Valkey store could not load; the shared tier is off:",
				error instanceof Error ? error.message : error,
			);
			return null;
		}
	}
	const kv = await openDenoKvStore();
	if (kv) return kv;
	return runsOnDeno() ? null : memoryStore();
}

/**
 * The process's shared store, or `null` when there is none here. Opened lazily on the first call and
 * memoised, so every caller shares one store and one failed attempt. Never throws.
 */
export function openSharedStore(): Promise<SharedStore | null> {
	shared ??= connectSharedStore(serverEnv().sharedStoreUrl);
	return shared;
}
// #endregion

// #region Global values
/** A value as {@link cachedGlobal} holds it: wrapped, so `null`, `false`, `0` and `""` are hits. */
interface Held {
	value: unknown;
	expiresAt: number;
}

/** The store refuses a value over 64 KiB; a value past this stays in memory. */
const KV_VALUE_MAX_BYTES = 60 * 1024;

/**
 * The memory tier, bounded by ARC. Its own TTL is infinite because each entry carries its caller's
 * (`expiresAt`), which {@link cachedGlobal} checks before serving it.
 */
const globals = new ArcCache<Held>({
	maxEntries: READ_CACHE_MAX_ENTRIES,
	ttlMs: Number.POSITIVE_INFINITY,
});

let warnedOversize = false;

/** Whether `held` may be written to the store. */
function fitsKv(held: Held): boolean {
	// shortcut: JSON size stands in for each adapter's own encoding with a 4 KiB margin, and a refused
	// write only costs other processes a fetch; measure the real encoding if values near the limit appear.
	try {
		return new TextEncoder().encode(JSON.stringify(held)).byteLength <= KV_VALUE_MAX_BYTES;
	} catch {
		return false;
	}
}

/** The miss path: the store, then `fetch`. A store hit fills memory for its remaining TTL. */
async function load(
	key: StoreKey,
	ttlMs: number,
	fetch: () => Promise<unknown>,
): Promise<Held> {
	const store = await openSharedStore();
	const stored = store ? await store.get<Held>(key) : null;
	if (stored && stored.expiresAt > Date.now()) return stored;
	const held: Held = { value: await fetch(), expiresAt: Date.now() + ttlMs };
	if (store && fitsKv(held)) {
		// Not awaited: the answer never waits on the store, and a failed write costs other processes a fetch.
		void store.set(key, held, ttlMs);
	} else if (store && !warnedOversize) {
		warnedOversize = true;
		console.warn("[cache:kv] a value over 60 KiB is served from memory only:", key);
	}
	return held;
}

/**
 * Read a small, global, PUBLIC value through memory → the shared store → `fetch` (Decision #341,
 * ruling E1 Q2): an FX table, a query's neighbour ids, reference data every viewer reads alike. Never
 * a tenant-scoped or RLS-scoped answer: every viewer and every process is served the one value under
 * `key`, so a viewer-scoped read belongs in an `ArcCache` under its tenant (`cache.ts`).
 *
 * A memory hit answers at once; a store hit fills memory for its remaining TTL; a miss calls `fetch`
 * once per key however many callers wait (single-flight), answers, and writes the store without
 * waiting. `null`, `false`, `0` and `""` are values, not misses. A value over 60 KiB stays in memory
 * only (the first is logged). Without a store it is memory → `fetch`. A rejection of `fetch` reaches
 * only that flight's callers and is never stored. A version enters `key` through
 * {@link cacheVersionTag}.
 */
export async function cachedGlobal<T>(
	key: StoreKey,
	ttlMs: number,
	fetch: () => Promise<T>,
): Promise<T> {
	const id = storeKeyId(key);
	const held = globals.get(id);
	if (held && held.expiresAt > Date.now()) return held.value as T;
	if (held) globals.delete(id);
	return (await globals.through(id, () => load(key, ttlMs, fetch))).value as T;
}
// #endregion

// #region Version keys
/**
 * Cross-process invalidation (Decision #339, ruling N2): the fat-service writer bumps a scope's
 * version in the shared store after its write commits, and readers fold the version into their cache
 * keys. One scope per global domain (`["catalogue"]`, `["fx"]`, `["reference"]`), one per affected
 * tenant where a write reaches other viewers (messaging: each participant's scope, which the writer
 * knows).
 *
 * **How a version enters a cache key — always through {@link cacheVersionTag}:** a `v` param of an
 * `ArcCache` key (`cacheKey(tenant, ns, { ...params, v: await cacheVersionTag(scope) })`) or a part
 * of a {@link cachedGlobal} key. A bump changes the key, so each process misses on its next read once
 * its check lapses (at most a second), and the orphaned entry ages out under its own TTL.
 *
 * TTL is the guarantee, the version the optimisation: a write made outside the services (the SQL
 * console, a cron job) and a lost bump are covered by the TTL alone. A process without a store (the
 * `vite` dev server, a runtime without `--unstable-kv`) keeps its versions in memory, so a bump still
 * reaches every other tenant's read in that process; only other processes fall back to the TTL.
 *
 * A reader that must hear a bump as it happens — the chat's long-poll — waits on the scope's key
 * through {@link watchCacheVersion} instead of re-reading it.
 */

/** How long a process trusts a version it read: at most one store read per scope per second. */
const VERSION_CHECK_MS = 1_000;

/** Each scope's version as this process last read (or wrote) it. */
const versions = new ArcCache<string | null>({
	maxEntries: READ_CACHE_MAX_ENTRIES,
	ttlMs: VERSION_CHECK_MS,
});

/**
 * Without a store, each scope's version as this process bumped it. Never expires: a version that
 * lapsed would revert its scope to `"v0"` and re-key every reader onto entries stored before the bump.
 * shortcut: a scope evicted here within its readers' TTL of its bump can revive a pre-bump entry,
 * which takes 4,096 other bumps in that window on one store-less process; key by a per-process epoch then.
 */
const localVersions = new ArcCache<string>({
	maxEntries: READ_CACHE_MAX_ENTRIES * 8,
	ttlMs: Number.POSITIVE_INFINITY,
});

/** The store key holding a scope's version. */
function versionKey(scope: readonly string[]): StoreKey {
	return ["cache", "v", ...scope];
}

/**
 * Bump `scope`'s version: a fresh random id under `["cache","v",...scope]`, written with no TTL.
 * Called by the writer after its write commits. The writer's own process sees the new version at
 * once; every other process within {@link VERSION_CHECK_MS}. Without a store the version is held in
 * this process only ({@link localVersions}); when the store's write fails it does nothing (the TTL
 * backstops it). Resolves once written; never rejects.
 */
export async function bumpCacheVersion(scope: readonly string[]): Promise<void> {
	const store = await openSharedStore();
	const version = crypto.randomUUID();
	const id = JSON.stringify(scope);
	if (store) {
		const written = await store.set(versionKey(scope), version);
		if (!written) return;
	} else {
		localVersions.set(id, version);
	}
	versions.delete(id); // detaches a read from before the bump, so its answer cannot overwrite this
	versions.set(id, version);
}

/**
 * `scope`'s current version, read from the store at most once a second per process (concurrent reads
 * share one). `null` until the scope is first bumped, and on a failed read, so the TTL governs.
 * Without a store it is this process's own bump ({@link localVersions}). Never rejects. To key a
 * cache by it, use {@link cacheVersionTag}.
 */
export function cacheVersion(scope: readonly string[]): Promise<string | null> {
	const id = JSON.stringify(scope);
	return versions.through(id, async () => {
		const store = await openSharedStore();
		if (!store) return localVersions.get(id) ?? null;
		const value = await store.get<unknown>(versionKey(scope));
		return typeof value === "string" ? value : null;
	});
}

/**
 * `scope`'s version as a cache-key component, valid in an `ArcCache` key and in a store key alike:
 * the version, or `"v0"` while there is none. The one way a version enters a key.
 */
export async function cacheVersionTag(scope: readonly string[]): Promise<string> {
	return (await cacheVersion(scope)) ?? "v0";
}

/**
 * A wait on one scope's version — what the live-update long-poll holds a request on (Decision #339,
 * ruling N2). It is opened on the version as it stands, so a bump that lands at ANY point after
 * {@link watchCacheVersion} resolved is seen, however long before `changed` is called: open the watch
 * first, then read, then wait, and no write can fall between the read and the wait.
 */
export interface CacheVersionWatch {
	/**
	 * Resolves `true` once the scope has been bumped past the version the watch opened on (at once if it
	 * already has), or `false` when `timeoutMs` passes or `signal` aborts first; either way the watch is
	 * then closed. A wake also hands this process the new version, so its next keyed read misses at once
	 * rather than a second later. Call it once. Never rejects.
	 */
	changed(timeoutMs: number, signal?: AbortSignal): Promise<boolean>;
	/** Close the watch without waiting on it. Idempotent. */
	close(): void;
}

/**
 * Watch `scope`'s version through the store's {@link SharedStore.watch}. `null` without a store, on a
 * store that cannot watch, or when the watch cannot open within the store's bound: the caller then
 * answers at once and its client retries later. Never rejects. The caller closes it — through
 * {@link CacheVersionWatch.changed} or `close()`.
 */
export async function watchCacheVersion(
	scope: readonly string[],
): Promise<CacheVersionWatch | null> {
	const store = await openSharedStore();
	if (!store) return null;
	const watch: StoreWatch | null = await store.watch(versionKey(scope));
	if (!watch) return null;
	let closed = false;
	const close = () => {
		if (closed) return;
		closed = true;
		watch.close();
	};
	const id = JSON.stringify(scope);

	return {
		close,
		changed(timeoutMs, signal) {
			return new Promise<boolean>((resolve) => {
				if (closed || signal?.aborted) {
					close();
					resolve(false);
					return;
				}
				let settled = false;
				const finish = (moved: boolean) => {
					if (settled) return;
					settled = true;
					clearTimeout(timer);
					signal?.removeEventListener("abort", abort);
					close();
					resolve(moved);
				};
				const abort = () => finish(false);
				const timer = setTimeout(abort, timeoutMs);
				signal?.addEventListener("abort", abort, { once: true });
				watch.next().then((next) => {
					if (settled) return;
					if (!next) return finish(false);
					versions.delete(id);
					if (next.value !== undefined) {
						versions.set(id, typeof next.value === "string" ? next.value : null);
					}
					finish(true);
				}, () => finish(false));
			});
		},
	};
}
// #endregion

// #region Testing
/**
 * Swap the shared store for `store` (a stub, an adapter over a test server, or `null` for none) and
 * forget every cached value and version; `undefined` restores the real open. Tests only.
 */
export function setSharedStoreForTesting(store: SharedStore | null | undefined): void {
	shared = store === undefined ? undefined : Promise.resolve(store);
	globals.clear();
	versions.clear();
	localVersions.clear();
}

/**
 * {@link setSharedStoreForTesting} with a Deno KV handle (a stub, or a real in-memory KV) seen
 * through the Deno KV adapter, as the store reaches the app on Deno. Tests only.
 */
export function setSharedKvForTesting(kv: DenoKvHandle | null | undefined): void {
	setSharedStoreForTesting(kv ? denoKvStore(kv) : kv);
}
// #endregion
