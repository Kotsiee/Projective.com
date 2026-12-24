import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { ACTING_BALANCE_KEY, type ActingBalance } from "@web/features/shell/core/acting-balance.ts";
import { AccountService } from "@web/features/shell/core/AccountService.ts";
import { WALLET_CACHE_PREFIX } from "@web/features/wallet/core/wallet-invalidate.ts";
import { readCache, writeCache } from "@web/utils/query-cache.ts";

/** How long a balance counts as fresh: short, so reopening the panel re-reads money behind the paint. */
const FRESH_MS = 8_000;

/**
 * useActingBalance — the acting account's spendable balance, read when the surface that prints it
 * mounts (the account panel, which unmounts on close) and never before. The last answer paints at once
 * from the tab's cache and is read again behind itself; any money write drops it with the rest of the
 * wallet's reads. `null` until there is a figure to print, and for a surface that has none.
 */
export function useActingBalance(enabled: boolean): ActingBalance | null {
	const balance = useSignal<ActingBalance | null>(null);
	useEffect(() => {
		if (!enabled) {
			balance.value = null;
			return;
		}
		const key = `${WALLET_CACHE_PREFIX}${ACTING_BALANCE_KEY}`;
		const kept = readCache<ActingBalance>(key);
		if (kept) balance.value = kept.data;
		if (kept && !kept.stale) return;
		let live = true;
		void AccountService.balance().then((read) => {
			if (read) writeCache(key, read, FRESH_MS);
			if (live) balance.value = read;
		});
		return () => {
			live = false;
		};
	}, [enabled]);
	return balance.value;
}
