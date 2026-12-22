import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { Icon } from "@projective/ui/icons";
import { PriceBlock, SeatSummary } from "../components/lane-parts.tsx";
import "../styles/entity-view.css";
import { basketIds, hydrateBasket } from "../core/basket-state.ts";
import { commitBasket, commitBuyNow } from "../core/booking-commits.ts";
import { seedSimulation, type SimulationFacts } from "../core/simulation.ts";
import { signInHref } from "../core/view-model.ts";
import { type EntityArchetype, offerFor, seatCapacityFor } from "../core/entity-archetype.ts";
import { offerSummaryFor } from "../core/offer-summary.ts";
import { cohortTermsSentence } from "../core/cohort-terms.ts";
import { protectionFor } from "../core/lane-terms.ts";
import { browserZone } from "../core/sitting-time.ts";
import type { HeadlinePrice } from "../core/view-pricing.ts";
import BuyNowModal from "@web/features/checkout/islands/BuyNowModal.island.tsx";
import { purchasableKindOf } from "@web/features/checkout/core/purchasable.ts";
import { BookingCtaRig } from "../components/BookingCtaRig.tsx";
import BookingPanels from "./BookingPanels.island.tsx";
import { announce, currentOffer } from "../core/booking-state.ts";
import type { EntityView } from "@projective/types/explore";
import type { ServiceBookingOffer } from "@projective/types/services";
import type { HrefContext } from "@features/explore/core/routing.ts";

/**
 * EntityBuyBar — the ≤767px transactional block (`DESIGN_SYSTEM.md` §D.7.4).
 *
 * Below the frame breakpoint (1024px of content) the purchase card is not rendered — it is a page column now,
 * and four tracks inside a content region the shell has already narrowed leave ~350px for the content
 * itself. So the entire transaction lives here instead. Measured at 390x844 before this existed, a
 * product page rendered its price, "Buy now", "Add to basket" and "Message" all at `0x0` — a commerce
 * surface with no price and no purchase path on a phone.
 *
 * **The duty TRANSFERS; it does not duplicate.** This block is revealed by media query exactly where
 * the lane is not, so the two are mutually exclusive by `display` and only ever one is in the
 * accessibility tree. Both derive their offer from {@link offerFor}, their price from
 * `headlinePriceFor`, and their button treatment from the SAME `.evp-cta__btn` classes — so the phone
 * and the desktop cannot drift into quoting different things or ranking them differently.
 *
 * Same pattern as `.pf-header__actions` on the profile page and the `/wallet` header switcher
 * (§8 Decision #63).
 */

export interface EntityBuyBarProps {
	view: EntityView;
	archetype: EntityArchetype;
	price: HeadlinePrice;
	authed: boolean;
	ctx: HrefContext;
	/**
	 * The SSR-resolved booking offer.
	 *
	 * It arrives as a prop rather than being fetched, so the first byte carries the right verb on the
	 * one control this page exists for. Resolving it in an effect would paint an absent or wrong
	 * primary and then change it under the reader's cursor.
	 */
	offer: ServiceBookingOffer;
	/**
	 * The owner's buyer simulation (Decision #217 (j)): every commit resolves locally with its
	 * would-be outcome (`core/simulation.ts`), and the owner's own basket is never read.
	 */
	simulation?: SimulationFacts;
}

export default function EntityBuyBar(
	{ view, archetype, price, authed, ctx, offer, simulation }: EntityBuyBarProps,
): JSX.Element {
	seedSimulation(simulation);
	const { item } = view;
	const archetypeOffer = offerFor(archetype);
	const added = basketIds.value.includes(item.id);
	const capacity = seatCapacityFor(view, archetype, currentOffer.value ?? offer);
	// The reader's zone once the browser says it; the first byte prints a cohort's times in UTC.
	const zone = useSignal<string | null>(null);
	const cohortTerms = archetype === "cohort" ? cohortTermsSentence(offer.cohort, zone.value) : null;
	// The format's own protection, in the card's words (`core/lane-terms.ts`); a format the card states
	// no terms for keeps the general line.
	const protection = archetypeOffer.escrows
		? protectionFor(archetype)?.sentence ?? "Held in escrow, released when the work is approved."
		: null;

	// A simulation never reads the owner's own basket: what a buyer sees is an empty one.
	useEffect(() => {
		hydrateBasket(authed && !simulation);
		zone.value = browserZone();
	}, [authed]);

	const purchaseKind = purchasableKindOf(item);

	/**
	 * The two purchase handlers, passed INTO the rig rather than implemented in it.
	 *
	 * The basket and instant checkout are the checkout feature's flows and each already has one
	 * implementation (`basket-state.ts`, which mirrors optimistically and reverts a refusal;
	 * `requestBuyNow`, which bounces a guest and opens the panel). The rig calls these; it never grows a
	 * second copy — which is how two surfaces come to add a line under two different `itemType`s and
	 * stack two rows for one listing.
	 *
	 * They are TWO functions, one per control. A single shared one had to ask the offer which button had
	 * called it, and got it wrong: on a product the secondary "Add to basket" saw `primary.kind ===
	 * "buy_now"` and opened instant checkout instead of adding anything.
	 */
	async function onPrimaryPurchase(): Promise<boolean> {
		if (!authed) {
			globalThis.location.href = signInHref(item, ctx);
			return false;
		}
		if (!purchaseKind) return false;
		const out = await commitBuyNow({
			itemId: item.id,
			itemType: purchaseKind,
			title: item.title,
			sellerName: item.owner.name,
			signInHref: signInHref(item, ctx),
		}, authed);
		// The panel now owns the transaction, so the CTA does not settle: a check mark beside a modal the
		// buyer has not finished with would confirm something that has not happened. A simulated
		// purchase opens no panel and settles in place.
		return out.simulated;
	}

	async function onAddToBasket(): Promise<boolean> {
		if (!authed) {
			globalThis.location.href = signInHref(item, ctx);
			return false;
		}
		const out = await commitBasket(item);
		if (out.simulated) return true;
		announce(out.value.message);
		return out.value.ok;
	}

	return (
		<div class="evp-buybar">
			<PriceBlock
				amount={price.amount}
				fee={price.fee}
				fallback={price.fallback}
				unit={price.unit}
				isFloor={price.isFloor}
			/>

			{capacity && <SeatSummary capacity={capacity} />}
			{cohortTerms && <p class="evp-buybar__terms">{cohortTerms}</p>}

			{protection && (
				<p class="evp-buybar__note">
					<Icon name="shield" size="sm" aria-hidden /> {protection}
				</p>
			)}

			<BookingCtaRig
				offer={offer}
				layout="bar"
				inBasket={added}
				onPrimaryPurchase={purchaseKind ? onPrimaryPurchase : undefined}
				onAddToBasket={purchaseKind ? onAddToBasket : undefined}
			/>

			{
				/*
			  `host="body"`. Both transactional regions are always mounted — they hide each other by
			  `display`, and a portalled panel escapes a hidden ancestor entirely — so the modal layers
			  elect a single host rather than rendering twice. The buy bar is rendered unconditionally by
			  `EntityViewPage` while the lane only mounts when `viewLaneFor` resolves one, which makes
			  this the guaranteed host of last resort.
			*/
			}
			<BuyNowModal host="body" />
			<BookingPanels
				offer={offer}
				host="body"
				stages={view.service?.stages}
				intake={view.service?.intake}
				sessionPlan={view.service?.sessionPlan}
				currency={item.type === "services" || item.type === "products" ? item.currency : undefined}
				summary={offerSummaryFor(view)}
			/>
		</div>
	);
}
