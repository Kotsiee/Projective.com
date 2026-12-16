/**
 * shared-store-recording.testing — a shared store for the tests of its callers: the in-process store
 * with every read and write recorded, and one that never answers. A test hands it to
 * `setSharedStoreForTesting` and stands for another process by writing through
 * {@link RecordingStore.peer}. The adapters themselves are held by `shared-store.testing.ts`.
 */

import type { SharedStore, StoreKey } from "./shared-store.ts";
import { memoryStore } from "./shared-store-memory.ts";

// #region Recording
/** One write as the store received it. */
export interface RecordedWrite {
	key: StoreKey;
	value: unknown;
	/** The TTL it was written with; absent on a version key. */
	ttlMs?: number;
}

/** A store and what its callers asked of it. */
export interface RecordingStore {
	/** The store under test. */
	store: SharedStore;
	/** The same entries, unrecorded: another process's view of them. */
	peer: SharedStore;
	/** Every key read, in order. */
	reads: StoreKey[];
	/** Every write, in order. A deletion is not one. */
	writes: RecordedWrite[];
	/** How many watches are open. */
	watching(): number;
}

/** What {@link recordingStore} leaves out or breaks. */
export interface RecordingOptions {
	/** Every write lands but its promise never settles. */
	holdWrites?: boolean;
	/** The store cannot watch. */
	noWatch?: boolean;
}

/** A new {@link RecordingStore}. */
export function recordingStore(options: RecordingOptions = {}): RecordingStore {
	const peer = memoryStore();
	const reads: StoreKey[] = [];
	const writes: RecordedWrite[] = [];
	let open = 0;
	const store: SharedStore = {
		...peer,
		get(key) {
			reads.push(key);
			return peer.get(key);
		},
		set(key, value, ttlMs) {
			writes.push({ key, value, ttlMs });
			const written = peer.set(key, value, ttlMs);
			return options.holdWrites ? new Promise<never>(() => {}) : written;
		},
		async watch(key) {
			const watch = options.noWatch ? null : await peer.watch(key);
			if (!watch) return null;
			open++;
			let closed = false;
			return {
				next: () => watch.next(),
				close() {
					if (closed) return;
					closed = true;
					open--;
					watch.close();
				},
			};
		},
	};
	return { store, peer, reads, writes, watching: () => open };
}
// #endregion

// #region Broken stores
/** A store whose every call hangs. */
export function hungStore(): SharedStore {
	const hung = new Promise<never>(() => {});
	return {
		kind: "memory",
		get: () => hung,
		set: () => hung,
		delete: () => hung,
		watch: () => hung,
		close: () => Promise.resolve(),
	};
}

/** A store that answers every call as one whose server is down: a miss, a refused write, no watch. */
export function downStore(): SharedStore {
	return {
		kind: "memory",
		get: () => Promise.resolve(null),
		set: () => Promise.resolve(false),
		delete: () => Promise.resolve(),
		watch: () => Promise.resolve(null),
		close: () => Promise.resolve(),
	};
}
// #endregion
