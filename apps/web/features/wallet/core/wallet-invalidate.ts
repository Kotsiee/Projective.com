import { invalidateCache } from "@web/utils/query-cache.ts";

/**
 * wallet-invalidate — the one door other features use to drop the wallet's cached reads after a write
 * that may have moved money (a checkout, a card payment, a refund, a stage funded). Dependency-free on
 * purpose: importing it never pulls the wallet's key builders (`wallet-cache.ts`) into another bundle.
 */

/** The prefix every wallet cache entry is filed under (`wallet-cache.ts` builds the keys). */
export const WALLET_CACHE_PREFIX = "wallet:";

/** Drop every cached wallet answer — after any write that may have moved money. */
export function invalidateWalletCache(): void {
	invalidateCache(WALLET_CACHE_PREFIX);
}
