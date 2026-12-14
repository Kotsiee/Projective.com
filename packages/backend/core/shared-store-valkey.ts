/**
 * shared-store-valkey — the shared tier on one Valkey server every instance shares (Decision #757):
 * DigitalOcean Managed Caching in LON1, on the app's VPC, named by `SHARED_STORE_URL` (`rediss://` in
 * a hosted environment). It is what lets version keys, the chat long-poll's wake and the session
 * guard's held answers reach every instance once the app runs on more than one.
 *
 * Loaded by dynamic import only when `SHARED_STORE_URL` names a server (`kv.ts`), so no other process
 * evaluates `@redis/client`. It runs unchanged on Deno 2 and Node: the client speaks over `node:net`
 * and `node:tls`, and TLS verifies the server's certificate against the URL's host name.
 *
 * Never a dependency, like every adapter: the connection opens in the background and reconnects on its
 * own; while it is down, every command fails at once (no offline queue), so a read is a miss, a write
 * is `false` and a watch does not open. Every command is bounded by {@link VALKEY_COMMAND_TIMEOUT_MS}.
 *
 * Keys live under {@link VALKEY_KEY_PREFIX}. Version keys carry no TTL, so the server's eviction policy
 * must be a `volatile-*` one (only keys with a TTL are evicted): a version evicted would revert its
 * scope to `"v0"` (SYSTEM_ARCHITECTURE §The shared tier). A watch is a `SUBSCRIBE` on the key's own
 * channel, and every write or delete through this adapter publishes on it.
 */

import { createClient } from "@redis/client";
import {
	decodeStoreValue,
	encodeStoreValue,
	settleWithin,
	type SharedStore,
	type StoreKey,
	storeKeyId,
	type StoreWatch,
	WATCH_OPEN_MS,
} from "./shared-store.ts";

// #region Bounds
/**
 * The longest any one command may take before it counts as failed: a miss, `false`, or no watch. A
 * backstop for the paths without their own bound; an answer path's tighter bound still applies.
 */
export const VALKEY_COMMAND_TIMEOUT_MS = 250;

/** How long one connection attempt may take. */
const CONNECT_TIMEOUT_MS = 1_000;

/** The longest wait between reconnection attempts. */
const RECONNECT_MAX_MS = 5_000;

/** Every key and watch channel this adapter writes starts with this, so the server can be shared. */
export const VALKEY_KEY_PREFIX = "pj:";

/** A reconnection delay: 100 ms doubling, at most {@link RECONNECT_MAX_MS}. Never gives up. */
function reconnectDelay(retries: number): number {
	return Math.min(100 * 2 ** retries, RECONNECT_MAX_MS);
}
// #endregion

// #region Adapter
/** A key's name on the server. */
function serverKey(key: StoreKey): string {
	return `${VALKEY_KEY_PREFIX}${storeKeyId(key)}`;
}

/** The channel a key's writes are published on. */
function watchChannel(key: StoreKey): string {
	return `${VALKEY_KEY_PREFIX}watch:${storeKeyId(key)}`;
}

/** A watch this adapter holds open, ended when the subscriber connection drops. */
interface OpenWatch {
	end(): void;
}

/**
 * A {@link SharedStore} on the Valkey server at `url` (`redis://` or `rediss://`, credentials in the
 * URL). Returns at once; the connection opens in the background.
 */
export function valkeyStore(url: string): SharedStore {
	const client = createClient({
		url,
		disableOfflineQueue: true,
		socket: { connectTimeout: CONNECT_TIMEOUT_MS, reconnectStrategy: reconnectDelay },
	});
	let warned = false;
	const warn = (what: string) => (error: unknown) => {
		if (warned) return;
		warned = true;
		console.warn(
			`[cache:store] Valkey ${what}; the shared tier reads as a miss until it reconnects:`,
			error instanceof Error ? error.message : error,
		);
	};
	client.on("error", warn("is unreachable"));
	client.on("ready", () => warned = false);
	client.connect().catch(() => {});

	/** The subscriber connection, opened on the first watch. */
	let subscriber: ReturnType<typeof client.duplicate> | undefined;
	let subscriberUp: Promise<unknown> | undefined;
	const watches = new Set<OpenWatch>();
	const endWatches = () => {
		for (const watch of [...watches]) watch.end();
	};
	const subscriberReady = () => {
		if (!subscriber) {
			subscriber = client.duplicate();
			subscriber.on("error", (error: unknown) => {
				endWatches();
				warn("dropped its subscriber connection")(error);
			});
			subscriber.on("end", endWatches);
			subscriberUp = subscriber.connect().catch(() => {});
		}
		return subscriberUp!;
	};

	/** `run`'s reply, or `undefined` when the client is down, the command failed or it took too long. */
	const command = <T>(run: () => Promise<T>): Promise<T | undefined> => {
		if (!client.isReady) return Promise.resolve(undefined);
		try {
			return settleWithin(run(), VALKEY_COMMAND_TIMEOUT_MS);
		} catch {
			return Promise.resolve(undefined);
		}
	};

	/** Tell the key's watchers it changed. Not awaited: a lost notice costs a watcher its wait. */
	const announce = (key: StoreKey) => {
		void command(() => client.publish(watchChannel(key), ""));
	};

	const read = async (key: StoreKey): Promise<unknown> => {
		const text = await command(() => client.get(serverKey(key)));
		return typeof text === "string" ? decodeStoreValue(text) : text === null ? null : undefined;
	};

	return {
		kind: "valkey",
		async get<T>(key: StoreKey): Promise<T | null> {
			return ((await read(key)) ?? null) as T | null;
		},
		async set(key, value, ttlMs) {
			const text = encodeStoreValue(value);
			if (text === null) return false;
			const reply = await command(() =>
				ttlMs === undefined ? client.set(serverKey(key), text) : client.set(serverKey(key), text, {
					expiration: { type: "PX", value: Math.max(1, Math.ceil(ttlMs)) },
				})
			);
			if (reply !== "OK") return false;
			announce(key);
			return true;
		},
		async delete(key) {
			await command(() => client.del(serverKey(key)));
			announce(key);
		},
		async watch(key) {
			if (!client.isReady) return null;
			await settleWithin(subscriberReady(), WATCH_OPEN_MS);
			if (!subscriber?.isReady) return null;
			return await openWatch(subscriber, watchChannel(key), () => read(key), watches);
		},
		async close() {
			endWatches();
			await Promise.allSettled([client.close(), subscriber?.close()]);
		},
	};
}

/**
 * Subscribe to `channel` and wait for its first notice. `null` when the subscription is not
 * acknowledged within {@link WATCH_OPEN_MS}. A notice reads the key's value through `read`.
 */
async function openWatch(
	subscriber: ReturnType<ReturnType<typeof createClient>["duplicate"]>,
	channel: string,
	read: () => Promise<unknown>,
	watches: Set<OpenWatch>,
): Promise<StoreWatch | null> {
	let noticed = false;
	let closed = false;
	let wake: (() => void) | undefined;
	const listener = () => {
		noticed = true;
		wake?.();
	};
	const subscribed = await settleWithin(
		subscriber.subscribe(channel, listener).then(() => true),
		WATCH_OPEN_MS,
	);
	const close = () => {
		if (closed) return;
		closed = true;
		watches.delete(open);
		subscriber.unsubscribe(channel, listener).catch(() => {});
		wake?.();
	};
	const open: OpenWatch = { end: close };
	if (!subscribed) {
		close();
		return null;
	}
	watches.add(open);
	return {
		close,
		async next() {
			if (!noticed && !closed) await new Promise<void>((resolve) => wake = resolve);
			if (!noticed) return undefined;
			const value = await read();
			return { value };
		},
	};
}
// #endregion
