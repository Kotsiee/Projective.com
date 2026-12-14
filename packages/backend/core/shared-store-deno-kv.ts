/**
 * shared-store-deno-kv — the shared tier over Deno KV, the default on Deno (Decision #757).
 *
 * `Deno.openKv` is unstable-gated (`--unstable-kv`, which `deno task serve` passes), may be refused by
 * permissions, or may fail to open. Each of those is `null`, and the app runs on its memory tiers.
 * `openSharedStore` (`kv.ts`) attempts the open once per process and memoises it, success or failure,
 * so a missing KV never costs a syscall per request.
 *
 * This is the one file of the shared tier that names Deno. RT11 removes it with the Deno runtime.
 */

import {
	settleWithin,
	type SharedStore,
	type StoreKey,
	type StoreWatch,
	WATCH_OPEN_MS,
} from "./shared-store.ts";

// #region Runtime
/** A Deno KV handle, or a test's stand-in for one. */
export type DenoKvHandle = Deno.Kv;

/** The part of the `Deno` global this adapter reads, absent on another runtime. */
interface DenoGlobal {
	version?: { deno?: unknown };
	openKv?: () => Promise<Deno.Kv>;
}

function denoGlobal(): DenoGlobal | undefined {
	return (globalThis as { Deno?: DenoGlobal }).Deno;
}

/** Whether this process runs on Deno. */
export function runsOnDeno(): boolean {
	return typeof denoGlobal()?.version?.deno === "string";
}

/**
 * Open Deno KV as a {@link SharedStore}, tolerating every reason it might not exist: another
 * runtime, no `--unstable-kv` (the property is then absent), a permission refusal, a failed open.
 * Resolves to `null` for each; never rejects.
 */
export async function openDenoKvStore(): Promise<SharedStore | null> {
	try {
		const deno = denoGlobal();
		const openKv = deno?.openKv;
		return typeof openKv === "function" ? denoKvStore(await openKv.call(deno)) : null;
	} catch {
		return null;
	}
}
// #endregion

// #region Adapter
/**
 * `kv` as a {@link SharedStore}. A key passes to KV as it is, a TTL as `expireIn`, and a watch is
 * `kv.watch` on the one key; a failed or refused call is a miss, `false` or `null`. A handle without
 * `watch` (a test's stub) cannot be watched.
 */
export function denoKvStore(kv: DenoKvHandle): SharedStore {
	return {
		kind: "deno-kv",
		async get<T>(key: StoreKey): Promise<T | null> {
			try {
				const entry = await kv.get<T>(key as Deno.KvKey);
				return entry?.value ?? null;
			} catch {
				return null;
			}
		},
		async set(key, value, ttlMs) {
			try {
				await (ttlMs === undefined
					? kv.set(key as Deno.KvKey, value)
					: kv.set(key as Deno.KvKey, value, { expireIn: ttlMs }));
				return true;
			} catch {
				return false;
			}
		},
		async delete(key) {
			try {
				await kv.delete(key as Deno.KvKey);
			} catch {
				// A failed delete leaves the entry to its TTL.
			}
		},
		watch: (key) => watchKey(kv, key),
		close() {
			try {
				kv.close();
			} catch {
				// Already closed, or a stub without `close`.
			}
			return Promise.resolve();
		},
	};
}

/**
 * A watch on one key through `kv.watch`. The stream's first state is the baseline; a later state is a
 * change only when its versionstamp differs, because a watch may repeat a state it already sent.
 */
async function watchKey(kv: DenoKvHandle, key: StoreKey): Promise<StoreWatch | null> {
	if (typeof kv.watch !== "function") return null;
	let reader: ReadableStreamDefaultReader<Deno.KvEntryMaybe<unknown>[]>;
	try {
		reader = kv.watch([key as Deno.KvKey]).getReader();
	} catch {
		return null;
	}
	let closed = false;
	const close = () => {
		if (closed) return;
		closed = true;
		reader.cancel().catch(() => {});
	};
	const first = await settleWithin(reader.read(), WATCH_OPEN_MS);
	if (!first || first.done) {
		close();
		return null;
	}
	const baseline = first.value[0]?.versionstamp ?? null;
	return {
		close,
		async next() {
			while (!closed) {
				const read = await reader.read().catch(() => undefined);
				if (!read || read.done) return undefined;
				const entry = read.value[0];
				if ((entry?.versionstamp ?? null) === baseline) continue;
				return { value: entry?.value ?? null };
			}
			return undefined;
		},
	};
}
// #endregion
