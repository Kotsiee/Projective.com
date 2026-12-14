import { assert, assertEquals, assertNotEquals } from "@std/assert";
import {
	WALLET_CACHE_PREFIX,
	WALLET_CACHE_TTL_MS,
	walletActivityKey,
	walletLedgerKey,
} from "./wallet-cache.ts";
import type { WalletContext } from "./WalletService.ts";
import { test } from "@projective/testing";

const CTX: WalletContext = {
	wallet: "personal",
	currency: null,
	display: "GBP",
	timezone: "Europe/London",
};

test("wallet cache: every key is filed under the wallet prefix", () => {
	assert(walletLedgerKey(CTX, { limit: 40 })!.startsWith(WALLET_CACHE_PREFIX));
	assert(walletActivityKey(CTX, "30d", "all").startsWith(WALLET_CACHE_PREFIX));
});

test("wallet cache: an entry is fresh for at most ten seconds", () => {
	assert(WALLET_CACHE_TTL_MS > 0 && WALLET_CACHE_TTL_MS <= 10_000);
});

test("wallet cache: the display currency is part of every key", () => {
	const usd = { ...CTX, display: "USD" };
	assertNotEquals(walletLedgerKey(CTX, { limit: 40 }), walletLedgerKey(usd, { limit: 40 }));
	assertNotEquals(walletActivityKey(CTX, "30d", "all"), walletActivityKey(usd, "30d", "all"));
});

test("wallet cache: the wallet, the currency wallet and the time zone are inputs", () => {
	const base = walletLedgerKey(CTX, { limit: 40 });
	assertNotEquals(base, walletLedgerKey({ ...CTX, wallet: "team:t1" }, { limit: 40 }));
	assertNotEquals(base, walletLedgerKey({ ...CTX, currency: "EUR" }, { limit: 40 }));
	assertNotEquals(base, walletLedgerKey({ ...CTX, timezone: "America/New_York" }, { limit: 40 }));
	// An unknown zone is its own question, never confused with a named one.
	assertNotEquals(base, walletLedgerKey({ ...CTX, timezone: null }, { limit: 40 }));
});

test("wallet cache: a ledger key names every filter and the page size", () => {
	const all = walletLedgerKey(CTX, { limit: 40 });
	assertNotEquals(all, walletLedgerKey(CTX, { limit: 40, direction: "credit" }));
	assertNotEquals(all, walletLedgerKey(CTX, { limit: 40, search: "invoice" }));
	assertNotEquals(all, walletLedgerKey(CTX, { limit: 40, kinds: ["payout"] }));
	assertNotEquals(all, walletLedgerKey(CTX, { limit: 40, range: "30d" }));
	assertNotEquals(all, walletLedgerKey(CTX, { limit: 20 }));
});

test("wallet cache: only a first ledger page is kept", () => {
	assertEquals(walletLedgerKey(CTX, { limit: 40, cursor: "c1" }), null);
	assert(walletLedgerKey(CTX, { limit: 40, cursor: null }) !== null);
});

test("wallet cache: an activity key names its window and its flows", () => {
	const all = walletActivityKey(CTX, "30d", "all");
	assertNotEquals(all, walletActivityKey(CTX, "90d", "all"));
	assertNotEquals(all, walletActivityKey(CTX, "30d", "escrow"));
});

test("wallet cache: a key does not depend on the order its inputs were written in", () => {
	const reordered: WalletContext = {
		timezone: CTX.timezone,
		display: CTX.display,
		currency: CTX.currency,
		wallet: CTX.wallet,
	};
	assertEquals(
		walletLedgerKey(CTX, { limit: 40, direction: "debit" }),
		walletLedgerKey(reordered, { direction: "debit", limit: 40 }),
	);
});
