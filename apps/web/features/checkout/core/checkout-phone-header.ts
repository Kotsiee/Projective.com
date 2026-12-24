import { drillPhoneHeader, type PhoneHeader } from "@web/features/shell/core/phone-header.ts";
import {
	basketHref,
	carriedParams,
	checkoutStepOf,
	detailsEditHref,
	isCheckoutPath,
	ORDERS_PATH,
	ordersHref,
	preselectFrom,
	withCarry,
} from "./basket-model.ts";

/**
 * The phone header on a checkout page, or `null` for every other URL and for the order history, which is
 * a page of its own (DESIGN_SYSTEM.md §D.3).
 *
 * Back is always the previous step, with the basket, the owner and the carried params it was opened on.
 * The bottom bar leaves the three steps before the order: it is a phone's side navigation, and the
 * commit action needs the foot of the screen. It returns on the confirmation, whose job is to send the
 * buyer somewhere.
 *
 * The two focus steps carry no title: their step trail stands beside the arrow and names them.
 */
export function checkoutPhoneHeader(url: URL, owner: string): PhoneHeader | null {
	const path = url.pathname;
	if (!isCheckoutPath(path) || path === ORDERS_PATH || path.startsWith(`${ORDERS_PATH}/`)) {
		return null;
	}

	const sp = url.searchParams;
	const basketId = sp.get("basketId") ?? sp.get("basket");
	const carry = carriedParams(sp);

	switch (checkoutStepOf(path)) {
		case "basket":
			return drillPhoneHeader({
				title: "Basket",
				back: { href: "/explore", label: "Back to Explore" },
				bottomBar: false,
			});
		case "details":
			return drillPhoneHeader({
				title: null,
				back: { href: withCarry(basketHref(basketId, owner), carry), label: "Back to your basket" },
				bottomBar: false,
			});
		case "payment":
			return drillPhoneHeader({
				title: null,
				back: {
					href: detailsEditHref(basketId, owner, preselectFrom(sp), carry),
					label: "Back to details",
				},
				bottomBar: false,
			});
		case "confirmation":
			return drillPhoneHeader({
				title: "Order",
				back: { href: ordersHref(owner), label: "Back to your orders" },
			});
	}
}
