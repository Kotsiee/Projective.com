import { writeCache } from "@web/utils/query-cache.ts";
import type { WalletFlowFilter } from "@projective/types/finance";
import type { ActivityRange, TransactionListParams } from "../types/wallet-types.ts";
import type { WalletContext } from "./WalletService.ts";
import { ledgerApiParams } from "./wallet-model.ts";
import { invalidateWalletCache, WALLET_CACHE_PREFIX } from "./wallet-invalidate.ts";

/**
 * wallet-cache — the wallet's slice of the tab's stale-while-revalidate cache (`query-cache.ts`).
 *
 * Two reads are kept: a ledger FIRST page (the overview's preview, the Transactions page's filtered
 * feed) and an activity window (the cash flow and the analytics tiles). A key names every input the
 * answer depends on — the wallet, the currency wallet, the display currency the server converts into,
 * the time zone that decides "Today", and the read's own filters — so a different question can never
 * paint another one's money.
 *
 * Money must stay correct, so an entry is fresh for only {@link WALLET_CACHE_TTL_MS}: a cached answer
 * paints at once and is read again behind itself on almost every paint. Every POST the wallet makes
 * drops the whole slice (`api.ts`), as does every finished money movement (`WalletHome`), whatever
 * the movement's outcome.
 */

// #region Keys
// The prefix and the invalidation door live in the dependency-free `wallet-invalidate.ts`, so other
// features can drop wallet reads without importing these key builders.
export { invalidateWalletCache, WALLET_CACHE_PREFIX };

/** How long a wallet answer counts as fresh — short, so a cached paint is revalidated. */
export const WALLET_CACHE_TTL_MS = 8_000;

/**
 * The key of one wallet read: the read's name, then every input as a sorted query string. Each scope
 * input is named even when empty, so `?display=` and no display are one question, never two.
 */
function keyOf(read: string, ctx: WalletContext, params: Record<string, string>): string {
	const qs = new URLSearchParams({
		w: ctx.wallet ?? "",
		currency: ctx.currency ?? "",
		display: ctx.display ?? "",
		tz: ctx.timezone ?? "",
	});
	for (const [name, value] of Object.entries(params)) qs.set(name, value);
	qs.sort();
	return `${WALLET_CACHE_PREFIX}${read}?${qs.toString()}`;
}

/**
 * The key of a ledger page, or `null` for a page past the first: only a first page is kept, because a
 * keyset page is only meaningful after the pages before it.
 */
export function walletLedgerKey(ctx: WalletContext, params: TransactionListParams): string | null {
	if (params.cursor) return null;
	return keyOf("transactions", ctx, ledgerApiParams(params));
}

/** The key of an activity window over `range`, its movements narrowed by `flows`. */
export function walletActivityKey(
	ctx: WalletContext,
	range: ActivityRange,
	flows: WalletFlowFilter,
): string {
	return keyOf("activity", ctx, { range, source: flows });
}
// #endregion

// #region Writes
/** File a wallet answer under `key`, fresh for {@link WALLET_CACHE_TTL_MS}. */
export function rememberWallet<T>(key: string, data: T): void {
	writeCache(key, data, WALLET_CACHE_TTL_MS);
}

// #endregion
