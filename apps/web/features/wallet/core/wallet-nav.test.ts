import { assert, assertEquals, assertFalse } from "@std/assert";
import { walletPageHref } from "./wallet-model.ts";
import {
	WALLET_BODY_PARTIAL,
	WALLET_NAV_EVENT,
	WALLET_NAV_START_EVENT,
	walletNavLabel,
	walletSwapOwns,
	walletViewOf,
} from "./wallet-nav.ts";
import { test } from "@projective/testing";

/**
 * wallet-nav_test — the Wallet's in-place navigation (Decision #704). `walletSwapOwns` is the swap
 * host's guard: a client-nav click to anything it refuses is handed back to the browser, so a swap
 * only ever brings in a wallet page for the wallet already on screen. (An open dialog is the engine's
 * `hold`, walked in the browser: it is not a pure rule.)
 */

const ORIGIN = "http://127.0.0.1:14723";
const at = (href: string) => new URL(href, ORIGIN);
const PERSONAL = { wallet: "personal", currency: null };

test("walletViewOf — the four pages, and nothing else", () => {
	assertEquals(walletViewOf(at("/wallet")), "overview");
	assertEquals(walletViewOf(at("/wallet/")), "overview");
	assertEquals(walletViewOf(at("/wallet/transactions?w=personal")), "transactions");
	assertEquals(walletViewOf(at("/wallet/analytics")), "analytics");
	assertEquals(walletViewOf(at("/wallet/invoices")), "invoices");
	// A retired deep page redirects; it is never a swap's destination.
	assertEquals(walletViewOf(at("/wallet/payouts")), null);
	assertEquals(walletViewOf(at("/settings/verification")), null);
	assertEquals(walletViewOf(at("/walletx")), null);
});

test("walletSwapOwns — every page link the lane draws for this wallet", () => {
	for (const view of ["overview", "transactions", "analytics", "invoices"] as const) {
		const href = walletPageHref(view, "personal", "GBP", "3m", null);
		assert(walletSwapOwns(at(href), PERSONAL), href);
	}
	const narrowed = { wallet: "team:t-1", currency: "EUR" };
	assert(walletSwapOwns(at(walletPageHref("analytics", "team:t-1", "EUR", null, "EUR")), narrowed));
});

test("walletSwapOwns — another wallet or currency wallet is a full load", () => {
	assertFalse(walletSwapOwns(at("/wallet/analytics?w=team:t-1"), PERSONAL));
	assertFalse(walletSwapOwns(at("/wallet/analytics?w=personal&currency=EUR"), PERSONAL));
	assertFalse(
		walletSwapOwns(at("/wallet/analytics?w=personal"), { wallet: "personal", currency: "EUR" }),
	);
	// No `?w=` means the acting context's wallet, which the client cannot resolve: never assumed.
	assertFalse(walletSwapOwns(at("/wallet/analytics"), PERSONAL));
});

test("walletSwapOwns — nothing off the wallet's four pages", () => {
	assertFalse(walletSwapOwns(at("/wallet/methods?w=personal"), PERSONAL));
	assertFalse(walletSwapOwns(at("/settings/verification?w=personal"), PERSONAL));
});

test("the channel and the partial keep their names", () => {
	assertEquals(WALLET_BODY_PARTIAL, "wallet-body");
	assertEquals(WALLET_NAV_EVENT, "pj:wallet-nav");
	assertEquals(WALLET_NAV_START_EVENT, "pj:wallet-nav-start");
	assertEquals(walletNavLabel("invoices"), "Invoices & statements");
	assertEquals(walletNavLabel(null), "Wallet");
});
