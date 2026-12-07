import type { AccountSetup, ShellAccount } from "@projective/types/user";

/**
 * shell-identity-memo — the server's short-lived memory of each signed-in reader's shell identity
 * (the header's photo, name, ring and pip), so painting them into every page's first byte does not
 * cost the account and setup reads on every navigation.
 *
 * Keyed by user AND acting context, and filled only from reads made for a VERIFIED session (the
 * caller says so): a context decoded from an unverified cookie must never be able to write a face or
 * a name under somebody else's key. Each half is remembered with its own read time, so a fresh
 * `/api/user/me` read (write-through) refreshes the account without pretending the setup is fresh.
 *
 * Process-local and bounded: an entry lives {@link ShellIdentityMemoOptions.ttlMs} at most, the
 * oldest is evicted past {@link ShellIdentityMemoOptions.maxEntries}, and nothing here is
 * authoritative — the client revalidates a snapshot older than its own threshold.
 */

/** One remembered half, with the time it was read. */
export interface MemoPart<T> {
	value: T;
	at: number;
}

interface MemoEntry {
	account?: MemoPart<ShellAccount>;
	setup?: MemoPart<AccountSetup>;
}

/** Tunables (the defaults suit a header: a minute of staleness, a few thousand readers). */
export interface ShellIdentityMemoOptions {
	ttlMs?: number;
	maxEntries?: number;
	now?: () => number;
}

/** The memo. One process-wide instance lives in `UserBackendService`; tests make their own. */
export class ShellIdentityMemo {
	readonly #entries = new Map<string, MemoEntry>();
	readonly #ttlMs: number;
	readonly #maxEntries: number;
	readonly #now: () => number;

	constructor(options: ShellIdentityMemoOptions = {}) {
		this.#ttlMs = options.ttlMs ?? 60_000;
		this.#maxEntries = options.maxEntries ?? 5_000;
		this.#now = options.now ?? Date.now;
	}

	/** The entry key for a user in an acting context (`shellContextKey`). */
	static key(userId: string, contextKey: string): string {
		return `${userId}|${contextKey}`;
	}

	/** The current clock, as the memo reads it. */
	now(): number {
		return this.#now();
	}

	/** The halves still inside the TTL; an expired half reads as absent. */
	read(key: string): { account?: MemoPart<ShellAccount>; setup?: MemoPart<AccountSetup> } {
		const entry = this.#entries.get(key);
		if (!entry) return {};
		const now = this.#now();
		const fresh = <T>(part?: MemoPart<T>) => part && now - part.at < this.#ttlMs ? part : undefined;
		const account = fresh(entry.account);
		const setup = fresh(entry.setup);
		if (!account && !setup) this.#entries.delete(key);
		return { ...(account ? { account } : {}), ...(setup ? { setup } : {}) };
	}

	/** Remember a fresh account read. */
	primeAccount(key: string, account: ShellAccount): void {
		this.#write(key, { account: { value: account, at: this.#now() } });
	}

	/** Remember a fresh setup read. */
	primeSetup(key: string, setup: AccountSetup): void {
		this.#write(key, { setup: { value: setup, at: this.#now() } });
	}

	/** Drop every context of one user (sign-out, a change the next page must not paint stale). */
	forget(userId: string): void {
		const prefix = `${userId}|`;
		for (const key of [...this.#entries.keys()]) {
			if (key.startsWith(prefix)) this.#entries.delete(key);
		}
	}

	/** How many entries are held (tests, diagnostics). */
	get size(): number {
		return this.#entries.size;
	}

	#write(key: string, patch: MemoEntry): void {
		const current = this.#entries.get(key) ?? {};
		// Re-inserted so Map order is least-recently-written first — the eviction order.
		this.#entries.delete(key);
		this.#entries.set(key, { ...current, ...patch });
		while (this.#entries.size > this.#maxEntries) {
			const oldest = this.#entries.keys().next().value;
			if (oldest === undefined) break;
			this.#entries.delete(oldest);
		}
	}
}
