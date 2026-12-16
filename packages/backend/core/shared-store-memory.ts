/**
 * shared-store-memory — the shared tier held in this process: a bounded LRU with TTLs, one per process
 * (Decision #757). The default: what a process opens unless `SHARED_STORE_URL` names a server.
 *
 * It shares nothing across processes, so with more than one instance each keeps its own version keys
 * and invalidation between them falls back to the TTLs; that is the day `SHARED_STORE_URL` names a
 * Valkey server instead. Within the process it keeps the same contract as the shared adapters: values
 * pass through the same codec as Valkey's (so a read is a copy, and the same values are refused), and a
 * watch sees every write made here.
 */

import {
	decodeStoreValue,
	encodeStoreValue,
	type SharedStore,
	type StoreKey,
	storeKeyId,
	storeValueBytes,
	type StoreWatch,
} from "./shared-store.ts";

// #region Bounds
/** The most entries with a TTL held at once; past it the least recently used goes first. */
export const MEMORY_STORE_MAX_ENTRIES = 4_096;

/** The most bytes of encoded values with a TTL held at once (each value is at most 64 KiB). */
export const MEMORY_STORE_MAX_BYTES = 32 * 1024 * 1024;

/**
 * The most entries without a TTL (version keys) held at once. They are kept apart, so cache fills can
 * never push a version out: a version that went would revert its scope to `"v0"` and re-key readers
 * onto entries stored before its bump.
 * shortcut: past this many scopes the least recently used version still goes, which takes 4,096 other
 * bumps within its readers' TTL on one process; key by a per-process epoch then.
 */
export const MEMORY_STORE_MAX_HELD = 4_096;

/** Options for {@link memoryStore}; tests shrink the bounds and inject a clock. */
export interface MemoryStoreOptions {
	maxEntries?: number;
	maxBytes?: number;
	maxHeld?: number;
	now?: () => number;
}
// #endregion

// #region Adapter
/** One held value: its encoding, its size and when it expires (`null`: never). */
interface Entry {
	text: string;
	bytes: number;
	expiresAt: number | null;
}

/** A watcher on one key: told the key's value after each write or delete, ended when the store closes. */
interface Listener {
	tell(value: unknown): void;
	end(): void;
}

/** A new in-process {@link SharedStore}. */
export function memoryStore(options: MemoryStoreOptions = {}): SharedStore {
	const maxEntries = options.maxEntries ?? MEMORY_STORE_MAX_ENTRIES;
	const maxBytes = options.maxBytes ?? MEMORY_STORE_MAX_BYTES;
	const maxHeld = options.maxHeld ?? MEMORY_STORE_MAX_HELD;
	const now = options.now ?? Date.now;

	/** Entries with a TTL, least recently used first (a `Map` keeps insertion order). */
	const timed = new Map<string, Entry>();
	/** Entries without one, least recently used first. */
	const held = new Map<string, Entry>();
	const listeners = new Map<string, Set<Listener>>();
	let timedBytes = 0;

	const drop = (id: string) => {
		const entry = timed.get(id);
		if (entry) {
			timed.delete(id);
			timedBytes -= entry.bytes;
		}
		held.delete(id);
	};

	const tell = (id: string, value: unknown) => {
		for (const listener of [...(listeners.get(id) ?? [])]) listener.tell(value);
	};

	return {
		kind: "memory",
		get<T>(key: StoreKey): Promise<T | null> {
			const id = storeKeyId(key);
			const pool = timed.has(id) ? timed : held;
			const entry = pool.get(id);
			if (!entry) return Promise.resolve(null);
			if (entry.expiresAt !== null && entry.expiresAt <= now()) {
				drop(id);
				return Promise.resolve(null);
			}
			pool.delete(id);
			pool.set(id, entry);
			return Promise.resolve(decodeStoreValue(entry.text) as T | null);
		},
		set(key, value, ttlMs) {
			const text = encodeStoreValue(value);
			if (text === null) return Promise.resolve(false);
			const id = storeKeyId(key);
			drop(id);
			const entry: Entry = {
				text,
				bytes: storeValueBytes(text),
				expiresAt: ttlMs === undefined ? null : now() + ttlMs,
			};
			if (entry.expiresAt === null) {
				held.set(id, entry);
				while (held.size > maxHeld) held.delete(held.keys().next().value!);
			} else {
				timed.set(id, entry);
				timedBytes += entry.bytes;
				while (timed.size > maxEntries || timedBytes > maxBytes) {
					drop(timed.keys().next().value!);
				}
			}
			tell(id, decodeStoreValue(text));
			return Promise.resolve(true);
		},
		delete(key) {
			const id = storeKeyId(key);
			drop(id);
			tell(id, null);
			return Promise.resolve();
		},
		watch(key) {
			const id = storeKeyId(key);
			return Promise.resolve(watchOn(listeners, id));
		},
		close() {
			for (const own of [...listeners.values()]) {
				for (const listener of [...own]) listener.end();
			}
			timed.clear();
			held.clear();
			timedBytes = 0;
			return Promise.resolve();
		},
	};
}

/** A watch on `id`: the first write or delete after it opens is kept until {@link StoreWatch.next}. */
function watchOn(listeners: Map<string, Set<Listener>>, id: string): StoreWatch {
	let seen: { value: unknown } | undefined;
	let wake: ((next: { value: unknown } | undefined) => void) | undefined;
	let closed = false;
	const own = listeners.get(id) ?? new Set<Listener>();
	const close = () => {
		if (closed) return;
		closed = true;
		own.delete(listener);
		if (own.size === 0 && listeners.get(id) === own) listeners.delete(id);
		wake?.(seen);
	};
	const listener: Listener = {
		tell(value) {
			seen ??= { value };
			wake?.(seen);
		},
		end: close,
	};
	own.add(listener);
	listeners.set(id, own);
	return {
		close,
		next() {
			if (seen) return Promise.resolve(seen);
			if (closed) return Promise.resolve(undefined);
			return new Promise((resolve) => wake = resolve);
		},
	};
}
// #endregion
