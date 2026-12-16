import { page } from "@projective/render";
import { asAuthenticatedContext } from "@projective/types/auth";
import { buyerDetailsComplete } from "@projective/types/finance";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import CheckoutPaymentScreen from "@features/checkout/islands/CheckoutPaymentScreen.island.tsx";
import {
	carriedParams,
	checkoutStepHref,
	detailsEditHref,
	payInHrefs,
	payInRedirect,
	preselectFrom,
	withCarry,
} from "@features/checkout/core/basket-model.ts";
import { resolveCards, resolveCheckoutSession } from "@features/checkout/core/checkout-ssr.ts";

/**
 * `/checkout/payment` — step 3: which instrument, what it costs, and the commit.
 *
 * Thin controller. The whole projection the page renders — which account is paying, every payment
 * route with a reason on each refusal, what the wallet covers, the saved cards, the spending-limit
 * verdict, the gateway-contribution offer, the server-computed totals and everything currently
 * blocking Pay — is resolved synchronously from the fat services, so the first byte carries a
 * complete and honest state rather than a Pay button whose availability arrives later.
 *
 * ## The backward gate
 *
 * A buyer who deep-links here without complete delivery and billing details is sent back to step 2.
 * That is the mirror of the Details step's auto-skip, and the two use the SAME predicate —
 * `buyerDetailsComplete` — precisely so they cannot disagree: a session that may skip the form is a
 * session that may pay, and a session that may not skip it must not be shown a Pay button the server
 * is going to refuse. One predicate governs both directions.
 *
 * ## The currency it is paid in
 *
 * `?pay_in=` is the buyer's choice between their billing currency, through a locked conversion, and
 * the order's own (Decision #435). The server prices whichever it names; an address naming the billing
 * currency, a currency the order cannot be paid in, or a lower-case code is sent to its canonical form,
 * so one choice has one URL.
 *
 * **A `Response` returned from a `define.page` component is dead code** — it is a render function,
 * not a handler, and a whole surface has already been lost to that mistake in this codebase. The
 * redirect below is therefore returned from `define.handlers`.
 *
 * No hard capability guard: the member gate, the KYB gate, the provider rules and the instrument
 * checks are ALL enforced by the fat service, and refusing here as well would be a second copy of
 * rules that must not be able to disagree. The `(dashboard)` middleware bounces guests and the
 * deferred `finance.*` RLS is the real gate.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const context = asAuthenticatedContext(ctx.state.userContext);
		const actor = readActor(ctx);
		const bootstrap = await resolveCheckoutSession(context, ctx.url, actor);

		const sp = ctx.url.searchParams;
		const basketId = bootstrap.session.basketId || sp.get("basket");
		if (!buyerDetailsComplete(bootstrap.session.buyer)) {
			const location = withCarry(
				checkoutStepHref("details", basketId, bootstrap.owner, preselectFrom(sp)),
				carriedParams(sp),
			);
			return new Response(null, { status: 302, headers: { location } });
		}
		const canonical = payInRedirect(ctx.url, bootstrap.session.payIn);
		if (canonical) return new Response(null, { status: 302, headers: { location: canonical } });

		const { cards, defaultCardId } = await resolveCards(context, ctx.url, actor);
		ctx.state.title = "Payment · Projective";
		const detailsHref = detailsEditHref(
			basketId,
			bootstrap.owner,
			preselectFrom(sp),
			carriedParams(sp),
		);
		const payIn = payInHrefs(
			bootstrap.session.payIn,
			basketId,
			bootstrap.owner,
			preselectFrom(sp),
			carriedParams(sp),
		);
		return page({ bootstrap, cards, defaultCardId, detailsHref, payInHrefs: payIn });
	},
});

export default define.page<typeof handler>(function CheckoutPaymentPage({ data }) {
	return (
		<CheckoutPaymentScreen
			initial={data.bootstrap}
			cards={data.cards}
			defaultCardId={data.defaultCardId}
			detailsHref={data.detailsHref}
			payInHrefs={data.payInHrefs}
		/>
	);
});
