/**
 * shared-store — the one interface of the shared cache tier (Decision #757, building #756 (E)(c)).
 *
 * The shared tier holds small, global, public values that every process serves alike: `cachedGlobal`
 * values (`kv.ts`), query vectors, the session guard's held answers, and the version keys behind
 * cross-process invalidation (SYSTEM_ARCHITECTURE §The shared tier). It is an optimisation everywhere,
 * never a dependency: {@link connectSharedStore} answers `null` where there is none, and every caller
 * then runs on its memory tier alone.
 *
 * Three adapters keep one contract, and `shared-store.testing.ts` holds each of them to it:
 * - **Deno KV** (`shared-store-deno-kv.ts`): the default on Deno, where `--unstable-kv` allows it.
 * - **In-process** (`shared-store-memory.ts`): a bounded LRU with TTLs, one per process. The default
 *   on Node, where there is no Deno KV.
 * - **Valkey** (`shared-store-valkey.ts`): one server every instance shares, picked by
 *   `SHARED_STORE_URL`. Loaded by dynamic import only then, so no other process evaluates its client.
 *
 * Which one a process opens is `openSharedStore`'s choice (`kv.ts`). This module is the contract
 * alone: it imports nothing, so every adapter can import it.
 */

// #region Keys
/** One part of a {@link StoreKey}. */
export type StoreKeyPart = string | number | bigint | boolean;

/**
 * A shared-tier key: its parts in order, most general first (`["cache","v","fx"]`). Deno KV takes it
 * as a `Deno.KvKey` unchanged; the other adapters use {@link storeKeyId}.
 */
export type StoreKey = readonly StoreKeyPart[];

/**
 * A key as one string: its JSON, with a bigint part tagged so it cannot read as a number or a
 * string. Two keys are the same entry exactly when their ids are equal.
 */
export function storeKeyId(key: StoreKey): string {
	return JSON.stringify(key, (_, part) => typeof part === "bigint" ? { bigint: `${part}` } : part);
}
// #endregion

// #region Contract
/** Which adapter serves the tier. */
export type SharedStoreKind = "deno-kv" | "memory" | "valkey";

/**
 * The largest value any adapter writes: Deno KV's own limit, 64 KiB. Every adapter refuses a larger
 * one, so a write's fate never changes with the adapter. `cachedGlobal` writes only values of at most
 * 60 KiB of JSON (`kv.ts`), which keeps a margin under it.
 */
export const STORE_VALUE_LIMIT_BYTES = 64 * 1024;

/** How long opening a watch may take before the store answers that it cannot watch. */
export const WATCH_OPEN_MS = 1_000;

/**
 * The shared tier's store. Every method resolves; none rejects. A failure reads as a miss, a refused
 * write, or no watch, so a broken store can only cost a caller its memory tier's hit rate.
 *
 * A version key is an ordinary key written with no TTL: a bump is a {@link SharedStore.set} of a fresh
 * id, its read a {@link SharedStore.get}, and a long-poll waits on it with {@link SharedStore.watch}.
 */
export interface SharedStore {
	/** Which adapter this is, for a log line or a test. */
	readonly kind: SharedStoreKind;
	/**
	 * The value under `key`, or `null`: a miss, an entry past its TTL, or a read that failed. Never
	 * rejects. Deno KV and the in-process store add no time bound of their own; Valkey bounds every
	 * command at its command timeout. A caller on an answer path adds its own bound, and a read past it
	 * counts as a miss: 50 ms for a query vector, 100 ms for the catalogue's or an inbox's version.
	 * Deno KV can return an entry for a while after its TTL, so a caller that must not serve one late
	 * keeps its own `expiresAt` beside the value, as `cachedGlobal` and the session guard do.
	 */
	get<T = unknown>(key: StoreKey): Promise<T | null>;
	/**
	 * Write `value` under `key`, held for `ttlMs`. A version key passes no TTL and is held until it is
	 * written again. Resolves `true` once written, and `false` when the write failed or was refused (a
	 * value over {@link STORE_VALUE_LIMIT_BYTES}, or one the adapter cannot carry). Never rejects. A
	 * cache fill never awaits it (SA §The rules every server cache follows, rule 4); a version bump may.
	 *
	 * A value is JSON, or a `Uint8Array`, a `bigint` or a `Date` anywhere inside JSON. The in-process
	 * and Valkey stores refuse anything else (a `Map`, a class instance); Deno KV takes what V8's
	 * serialiser takes, so a caller writes only the common set.
	 */
	set(key: StoreKey, value: unknown, ttlMs?: number): Promise<boolean>;
	/** Drop `key`. Resolves once done or failed; never rejects. A watch on `key` sees it as `null`. */
	delete(key: StoreKey): Promise<void>;
	/**
	 * Open a watch on `key` as it stands: a write or delete of it that lands at any point after this
	 * resolves is seen, however long before {@link StoreWatch.next} is called. `null` when this store
	 * cannot watch, or when the watch did not open within {@link WATCH_OPEN_MS}; the caller then
	 * answers at once. Never rejects. The caller closes it.
	 */
	watch(key: StoreKey): Promise<StoreWatch | null>;
	/** Release the store's connections. Tests and shutdown only; the app's store lives as long as it. */
	close(): Promise<void>;
}

/** An open watch on one key ({@link SharedStore.watch}). */
export interface StoreWatch {
	/**
	 * Resolves `{ value }` once the key was written or deleted after the watch opened (at once if it
	 * already was), with its value then: `null` once deleted, `undefined` when the store saw the change
	 * but could not read the value. Resolves `undefined` instead when the watch ends first: closed, or
	 * its connection failed. Call it once. Never rejects.
	 */
	next(): Promise<{ value: unknown } | undefined>;
	/** Close the watch; a pending {@link StoreWatch.next} resolves `undefined`. Idempotent. */
	close(): void;
}
// #endregion

// #region Value codec
/**
 * The tag a {@link encodeStoreValue} object carries in place of a value JSON cannot hold. A NUL key,
 * so no real value has it; a plain object that does is refused.
 */
const TAG = "\u0000";

/** `bytes` as base64, in chunks so a large array never overflows the argument list. */
function toBase64(bytes: Uint8Array): string {
	let binary = "";
	for (let at = 0; at < bytes.length; at += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
	}
	return btoa(binary);
}

/** Base64 back to bytes. */
function fromBase64(text: string): Uint8Array {
	const binary = atob(text);
	const bytes = new Uint8Array(binary.length);
	for (let at = 0; at < binary.length; at++) bytes[at] = binary.charCodeAt(at);
	return bytes;
}

/** Thrown inside the replacer for a value the codec cannot carry. */
class Unencodable extends Error {}

/** The replacer: tags what JSON cannot hold, refuses what the codec cannot carry. */
function tagged(this: Record<string, unknown>, key: string, value: unknown): unknown {
	// `this[key]` is the value before `toJSON` ran, which is how a Date is seen as one.
	const raw = this[key];
	if (raw instanceof Uint8Array) return { [TAG]: "u8", v: toBase64(raw) };
	if (raw instanceof Date) return { [TAG]: "date", v: raw.toISOString() };
	if (typeof raw === "bigint") return { [TAG]: "big", v: `${raw}` };
	if (typeof raw === "number" && !Number.isFinite(raw)) return { [TAG]: "num", v: `${raw}` };
	if (typeof raw === "function" || typeof raw === "symbol") throw new Unencodable();
	if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
		const proto = Object.getPrototypeOf(raw);
		if (proto !== Object.prototype && proto !== null) throw new Unencodable();
		if (Object.hasOwn(raw, TAG)) throw new Unencodable();
	}
	return value;
}

/** The reviver: a tagged object back to its value. */
function untagged(_: string, value: unknown): unknown {
	if (value === null || typeof value !== "object" || !Object.hasOwn(value, TAG)) return value;
	const { [TAG]: tag, v } = value as Record<string, string>;
	switch (tag) {
		case "u8":
			return fromBase64(v);
		case "date":
			return new Date(v);
		case "big":
			return BigInt(v);
		case "num":
			return Number(v);
		default:
			return value;
	}
}

/**
 * `value` as the in-process and Valkey stores hold it: JSON with a `Uint8Array`, a `bigint`, a `Date`
 * and a non-finite number tagged. `null` when the value cannot be carried (see
 * {@link SharedStore.set}) or its encoding is over {@link STORE_VALUE_LIMIT_BYTES}.
 */
export function encodeStoreValue(value: unknown): string | null {
	try {
		const text = JSON.stringify({ v: value }, tagged);
		return storeValueBytes(text) <= STORE_VALUE_LIMIT_BYTES ? text : null;
	} catch {
		return null;
	}
}

/** An {@link encodeStoreValue} string back to its value; `null` for one that does not parse. */
export function decodeStoreValue(text: string): unknown {
	try {
		const held = JSON.parse(text, untagged) as { v?: unknown } | null;
		return held && typeof held === "object" && "v" in held ? held.v ?? null : null;
	} catch {
		return null;
	}
}

/** The UTF-8 size of an encoded value, which is what the limit counts. */
export function storeValueBytes(text: string): number {
	return new TextEncoder().encode(text).byteLength;
}
// #endregion

// #region Bounds
/**
 * `promise`'s value, or `undefined` once `ms` pass first or it rejects. The timer is always cleared,
 * and a rejection that lands after the bound is swallowed, never left unhandled.
 */
export async function settleWithin<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const settled = promise.catch(() => undefined);
	try {
		return await Promise.race([
			settled,
			new Promise<undefined>((resolve) => timer = setTimeout(() => resolve(undefined), ms)),
		]);
	} finally {
		clearTimeout(timer);
	}
}
// #endregion

// #region Choosing the store
/** What `SHARED_STORE_URL` names: a Valkey server, or nothing. */
export interface SharedStoreTarget {
	kind: "valkey";
	/** The server's URL, credentials included. Never logged. */
	url: string;
}

/** The `.env.example` placeholder, which counts as unset. */
const PLACEHOLDER = "XXXX-XXXX";

/**
 * Where `SHARED_STORE_URL` points. A `redis://` or `rediss://` URL is a Valkey server. Unset, empty
 * or the `XXXX-XXXX` placeholder is `null`. Anything else is `"invalid"`, which the caller treats as
 * unset after one warning. Pure.
 */
export function sharedStoreTarget(raw: string | undefined): SharedStoreTarget | "invalid" | null {
	const value = raw?.trim() ?? "";
	if (value === "" || value === PLACEHOLDER) return null;
	try {
		const url = new URL(value);
		if ((url.protocol === "redis:" || url.protocol === "rediss:") && url.hostname !== "") {
			return { kind: "valkey", url: value };
		}
	} catch {
		// Not a URL at all.
	}
	return "invalid";
}
// #endregion
