/**
 * kv.ts — the one shared Deno KV handle for the fat layer's cross-isolate caches.
 *
 * KV is an optimisation everywhere it is used, never a dependency: `Deno.openKv` is unstable-gated
 * (`--unstable-kv`, which `deno task serve` passes), may be refused by permissions, or may fail to
 * open. Every one of those is reported as `null`, and each caller degrades to its per-isolate memory
 * cache. The open is attempted once per isolate and memoised — success or failure — so a missing KV
 * never costs a syscall per request.
 */

import { ArcCache, READ_CACHE_MAX_ENTRIES } from "./cache.ts";

// #region Shared handle
/** The memoised open. `undefined` = not attempted yet; it then settles to a handle or `null`. */
let shared: Promise<Deno.Kv | null> | undefined;

/** Open Deno KV, tolerating every reason it might not exist. Resolves to `null`, never rejects. */
async function open(): Promise<Deno.Kv | null> {
	try {
		// `Deno.openKv` is unstable-gated; on a runtime without it the property is simply absent.
		const openKv = (Deno as { openKv?: () => Promise<Deno.Kv> }).openKv;
		return typeof openKv === "function" ? await openKv.call(Deno) : null;
	} catch {
		return null;
	}
}

/**
 * The isolate's shared Deno KV handle, or `null` when KV is unavailable here. Opened lazily on the
 * first call and memoised, so every caller shares one handle and one failed attempt. Never throws.
 */
export function openSharedKv(): Promise<Deno.Kv | null> {
	shared ??= open();
	return shared;
}
// #endregion

// #region Global values
/** A value as {@link cachedGlobal} holds it: wrapped, so `null`, `false`, `0` and `""` are hits. */
interface Held {
	value: unknown;
	expiresAt: number;
}

/** KV refuses a value over 64 KiB; a value past this stays in memory. */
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

/** A KV key as a memory key: its JSON, a bigint part tagged so it cannot read as a number. */
function keyId(key: Deno.KvKey): string {
	return JSON.stringify(key, (_, part) => typeof part === "bigint" ? { bigint: `${part}` } : part);
}

/** Whether `held` may be written to KV. */
function fitsKv(held: Held): boolean {
	// shortcut: JSON size stands in for KV's V8 encoding with a 4 KiB margin, and a refused write
	// only costs other isolates a fetch; measure the real encoding if values near the limit appear.
	try {
		return new TextEncoder().encode(JSON.stringify(held)).byteLength <= KV_VALUE_MAX_BYTES;
	} catch {
		return false;
	}
}

/** The miss path: KV, then `fetch`. A KV hit fills memory for its remaining TTL. */
async function load(
	key: Deno.KvKey,
	ttlMs: number,
	fetch: () => Promise<unknown>,
): Promise<Held> {
	const kv = await openSharedKv();
	const stored = kv ? (await kv.get<Held>(key).catch(() => null))?.value : null;
	if (stored && stored.expiresAt > Date.now()) return stored;
	const held: Held = { value: await fetch(), expiresAt: Date.now() + ttlMs };
	if (kv && fitsKv(held)) {
		// Not awaited: the answer never waits on KV, and a failed write costs other isolates a fetch.
		kv.set(key, held, { expireIn: ttlMs }).catch(() => {});
	} else if (kv && !warnedOversize) {
		warnedOversize = true;
		console.warn("[cache:kv] a value over 60 KiB is served from memory only:", key);
	}
	return held;
}

/**
 * Read a small, global, PUBLIC value through memory → Deno KV → `fetch` (Decision #341, ruling E1
 * Q2): an FX table, a query's neighbour ids, reference data every viewer reads alike. Never a
 * tenant-scoped or RLS-scoped answer: every viewer and every isolate is served the one value under
 * `key`, so a viewer-scoped read belongs in an `ArcCache` under its tenant (`cache.ts`).
 *
 * A memory hit answers at once; a KV hit fills memory for its remaining TTL; a miss calls `fetch`
 * once per key however many callers wait (single-flight), answers, and writes KV without waiting.
 * `null`, `false`, `0` and `""` are values, not misses. A value over 60 KiB stays in memory only
 * (the first is logged). Without KV it is memory → `fetch`. A rejection of `fetch` reaches only
 * that flight's callers and is never stored. A version enters `key` through {@link cacheVersionTag}.
 */
export async function cachedGlobal<T>(
	key: Deno.KvKey,
	ttlMs: number,
	fetch: () => Promise<T>,
): Promise<T> {
	const id = keyId(key);
	const held = globals.get(id);
	if (held && held.expiresAt > Date.now()) return held.value as T;
	if (held) globals.delete(id);
	return (await globals.through(id, () => load(key, ttlMs, fetch))).value as T;
}
// #endregion

// #region Version keys
/**
 * Cross-isolate invalidation (Decision #339, ruling N2): the fat-service writer bumps a scope's
 * version in KV after its write commits, and readers fold the version into their cache keys. One
 * scope per global domain (`["catalogue"]`, `["fx"]`, `["reference"]`), one per affected tenant
 * where a write reaches other viewers (messaging: each participant's scope, which the writer knows).
 *
 * **How a version enters a cache key — always through {@link cacheVersionTag}:** a `v` param of an
 * `ArcCache` key (`cacheKey(tenant, ns, { ...params, v: await cacheVersionTag(scope) })`) or a part
 * of a {@link cachedGlobal} key. A bump changes the key, so each isolate misses on its next read
 * once its check lapses (at most a second), and the orphaned entry ages out under its own TTL.
 *
 * TTL is the guarantee, the version the optimisation: a write made outside the services (the SQL
 * console, a cron job) and a lost bump are covered by the TTL alone. An isolate without KV (the
 * `vite` dev server, a runtime without `--unstable-kv`) keeps its versions in memory, so a bump
 * still reaches every other tenant's read in that isolate; only other isolates fall back to the TTL.
 *
 * A reader that must hear a bump as it happens — the chat's long-poll — waits on the scope's key
 * through {@link watchCacheVersion} instead of re-reading it.
 */

/** How long an isolate trusts a version it read: at most one KV read per scope per second. */
const VERSION_CHECK_MS = 1_000;

/** Each scope's version as this isolate last read (or wrote) it. */
const versions = new ArcCache<string | null>({
	maxEntries: READ_CACHE_MAX_ENTRIES,
	ttlMs: VERSION_CHECK_MS,
});

/**
 * Without KV, each scope's version as this isolate bumped it. Never expires: a version that lapsed
 * would revert its scope to `"v0"` and re-key every reader onto entries stored before the bump.
 * shortcut: a scope evicted here within its readers' TTL of its bump can revive a pre-bump entry,
 * which takes 4,096 other bumps in that window on one KV-less isolate; key by a per-isolate epoch then.
 */
const localVersions = new ArcCache<string>({
	maxEntries: READ_CACHE_MAX_ENTRIES * 8,
	ttlMs: Number.POSITIVE_INFINITY,
});

/** The KV key holding a scope's version. */
function versionKey(scope: readonly string[]): Deno.KvKey {
	return ["cache", "v", ...scope];
}

/**
 * Bump `scope`'s version: a fresh random id under `["cache","v",...scope]`. Called by the writer
 * after its write commits. The writer's own isolate sees the new version at once; every other
 * isolate within {@link VERSION_CHECK_MS}. Without KV the version is held in this isolate only
 * ({@link localVersions}); when the KV write fails it does nothing (the TTL backstops it). Resolves
 * once written; never rejects.
 */
export async function bumpCacheVersion(scope: readonly string[]): Promise<void> {
	const kv = await openSharedKv();
	const version = crypto.randomUUID();
	const id = JSON.stringify(scope);
	if (kv) {
		const written = await kv.set(versionKey(scope), version).then(() => true, () => false);
		if (!written) return;
	} else {
		localVersions.set(id, version);
	}
	versions.delete(id); // detaches a read from before the bump, so its answer cannot overwrite this
	versions.set(id, version);
}

/**
 * `scope`'s current version, read from KV at most once a second per isolate (concurrent reads share
 * one). `null` until the scope is first bumped, and on a failed read, so the TTL governs. Without KV
 * it is this isolate's own bump ({@link localVersions}). Never rejects. To key a cache by it, use
 * {@link cacheVersionTag}.
 */
export function cacheVersion(scope: readonly string[]): Promise<string | null> {
	const id = JSON.stringify(scope);
	return versions.through(id, async () => {
		const kv = await openSharedKv();
		if (!kv) return localVersions.get(id) ?? null;
		const entry = await kv.get<string>(versionKey(scope)).catch(() => null);
		return entry?.value ?? null;
	});
}

/**
 * `scope`'s version as a cache-key component, valid in an `ArcCache` key and in a Deno KV key alike:
 * the version, or `"v0"` while there is none. The one way a version enters a key.
 */
export async function cacheVersionTag(scope: readonly string[]): Promise<string> {
	return (await cacheVersion(scope)) ?? "v0";
}

/** How long opening a watch may take before this wait treats KV as absent. */
const WATCH_OPEN_MS = 1_000;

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
	 * then closed. A wake also hands this isolate the new version, so its next keyed read misses at once
	 * rather than a second later. Call it once. Never rejects.
	 */
	changed(timeoutMs: number, signal?: AbortSignal): Promise<boolean>;
	/** Close the watch without waiting on it. Idempotent. */
	close(): void;
}

/** `promise`, or `undefined` once `ms` pass first. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			promise,
			new Promise<undefined>((resolve) => timer = setTimeout(() => resolve(undefined), ms)),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Watch `scope`'s version (`kv.watch` on its key). `null` without KV, or when the watch cannot open
 * within {@link WATCH_OPEN_MS}: the caller then answers at once and its client retries later. Never
 * rejects. The caller closes it — through {@link CacheVersionWatch.changed} or `close()`.
 */
export async function watchCacheVersion(
	scope: readonly string[],
): Promise<CacheVersionWatch | null> {
	const kv = await openSharedKv();
	if (!kv || typeof kv.watch !== "function") return null;
	let reader: ReadableStreamDefaultReader<Deno.KvEntryMaybe<unknown>[]>;
	try {
		reader = kv.watch([versionKey(scope)]).getReader();
	} catch {
		return null;
	}
	let closed = false;
	const close = () => {
		if (closed) return;
		closed = true;
		reader.cancel().catch(() => {});
	};
	const first = await within(reader.read().catch(() => undefined), WATCH_OPEN_MS);
	if (!first || first.done) {
		close();
		return null;
	}
	const baseline = first.value[0]?.versionstamp ?? null;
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
				(async () => {
					while (!settled) {
						const next = await reader.read().catch(() => undefined);
						if (!next || next.done) return finish(false);
						const entry = next.value[0];
						// A watch may repeat a state it already sent; only a new versionstamp is a bump.
						if ((entry?.versionstamp ?? null) === baseline) continue;
						versions.delete(id);
						versions.set(id, typeof entry?.value === "string" ? entry.value : null);
						return finish(true);
					}
				})();
			});
		},
	};
}
// #endregion

// #region Testing
/**
 * Swap the shared handle for `kv` (a stub, or `null` for no KV) and forget every cached value and
 * version; `undefined` restores the real open. Tests only.
 */
export function setSharedKvForTesting(kv: Deno.Kv | null | undefined): void {
	shared = kv === undefined ? undefined : Promise.resolve(kv);
	globals.clear();
	versions.clear();
	localVersions.clear();
}
// #endregion
