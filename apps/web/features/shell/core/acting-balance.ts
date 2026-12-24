import type { WalletSwitcher } from "@projective/types/finance";

/**
 * acting-balance — the one figure the account panel prints beside "Wallet & payouts": what the acting
 * account can spend now. It is the balance `/home`'s pill carries (Decision #680), for the pages that
 * have no such band.
 *
 * Type-only imports: the panel is on every signed-in page, and the wallet's own client would bring its
 * schemas with it.
 */

/** The cache entry's name after the wallet prefix, so any money write drops it with the rest. */
export const ACTING_BALANCE_KEY = "acting-balance";

/** The acting account's spendable balance, in the currency the viewer reads money in. */
export interface ActingBalance {
	minor: number;
	currency: string;
	/** Part of it was converted, so it is drawn with `≈`. */
	estimated: boolean;
}

/**
 * The balance in a switcher read, or `null` when there is none to print: a malformed answer, or a
 * wallet the viewer may not open (the read then falls back to another account, whose money must not be
 * printed under this one's name).
 */
export function actingBalanceOf(
	switcher: Partial<WalletSwitcher> | null | undefined,
): ActingBalance | null {
	const available = switcher?.active?.available;
	if (!available || switcher.requested !== switcher.resolved) return null;
	const { minor, currency, estimated } = available;
	if (typeof minor !== "number" || !Number.isFinite(minor) || typeof currency !== "string") {
		return null;
	}
	return { minor, currency, estimated: estimated === true };
}
