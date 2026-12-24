/** The checkout on a phone (DESIGN_SYSTEM.md §D.3): one step back at a time, and no bottom bar until the order. */
import { assert, assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { checkoutPhoneHeader } from "./checkout-phone-header.ts";

const at = (address: string, owner = "personal") =>
	checkoutPhoneHeader(new URL(address, "https://projective.test"), owner);

test("checkout phone header: only the checkout's own steps have one", () => {
	for (const path of ["/", "/explore", "/checkout/orders", "/checkout/orders/ord-1"]) {
		assertEquals(at(path), null, path);
	}
});

test("checkout phone header: the bottom bar leaves the three steps before the order and returns after it", () => {
	const bar = (path: string) => at(path)?.bottomBar;
	assertEquals(bar("/checkout"), false);
	assertEquals(bar("/checkout/details"), false);
	assertEquals(bar("/checkout/payment"), false);
	assertEquals(bar("/checkout/confirmation?order=ord-1"), true);
});

test("checkout phone header: back is the step before, on the same basket and owner", () => {
	assertEquals(at("/checkout")?.back?.href, "/explore");

	const details = new URL(
		at("/checkout/details?basketId=bsk-1", "team:t1")!.back!.href,
		"https://x",
	);
	assertEquals(details.pathname, "/checkout");
	assert(details.search.includes("bsk-1"));
	assertEquals(details.searchParams.get("owner"), "team:t1");

	const payment = new URL(
		at("/checkout/payment?basketId=bsk-1", "team:t1")!.back!.href,
		"https://x",
	);
	assertEquals(payment.pathname, "/checkout/details");
	assert(payment.search.includes("bsk-1"));
	assertEquals(payment.searchParams.get("owner"), "team:t1");
});

test("checkout phone header: the two focus steps leave the naming to their step trail", () => {
	assertEquals(at("/checkout")?.title, "Basket");
	assertEquals(at("/checkout/details")?.title, null);
	assertEquals(at("/checkout/payment")?.title, null);
	assertEquals(at("/checkout/confirmation")?.title, "Order");
});
