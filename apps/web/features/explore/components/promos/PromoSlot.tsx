import type { JSX } from "preact";
import { Avatar, ProgressiveImage } from "@projective/ui/display";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { kindFallbackImage } from "@web/components/UserAvatar.tsx";
import { RailHeading } from "../RailHeading.tsx";
import { PromotedLabel } from "./PromotedLabel.tsx";
import { ConversionBanner } from "./ConversionBanner.tsx";
import type {
	EditorialPromo,
	PromoSlot as PromoSlotModel,
	SponsoredPromo,
} from "../../types/explore-types.ts";

/**
 * PromoSlot — the one reserved promo surface on Explore, in three variants: `sponsored` (a promoted
 * placement, featured as a two-cell `RailCell` at the head of its rail, or before an isolated results
 * feed), `cta` (a conversion banner) and `editorial` (a titled list of help reads).
 *
 * The sponsored and editorial slots draw no box (Decision #349): the editorial slot is typography on
 * the canvas, the sponsored slot a ghost that takes a tonal step on hover, and both reflow between
 * stacked and two columns on their container's width rather than the viewport's. The conversion slot
 * is the exception since Decision #669: a {@link ConversionBanner} in one of three formats, each a
 * region with its own contained ground. The placement's disclosure is the {@link PromotedLabel} that
 * opens its body — a required disclosure, the one container anti-tagification allows here, and never
 * a badge on the media — followed by why this listing is the one shown (Decision #770).
 *
 * A sponsored slot carries no `data-item-id`, so the organic trackers never count it. The
 * `PromotionTracker` island reads it by `data-promo-token` and makes its "Hide" button work.
 *
 * `authed` reaches only the conversion banner, which sends a signed-in reader past `/join`.
 */
export function PromoSlot(
	{ slot, authed = false }: { slot: PromoSlotModel; authed?: boolean },
): JSX.Element {
	switch (slot.variant) {
		case "sponsored":
			return <SponsoredVariant slot={slot} />;
		case "cta":
			return <ConversionBanner slot={slot} authed={authed} />;
		case "editorial":
			return <EditorialVariant slot={slot} />;
	}
}

function SponsoredVariant({ slot }: { slot: SponsoredPromo }): JSX.Element {
	return (
		<article
			class="ex-promo ex-promo--sponsored"
			data-promo-token={slot.token}
			data-promo-item={slot.itemId}
		>
			<div class="ex-media ex-media--16x10 ex-promo__media">
				<ProgressiveImage src={slot.media} placeholder={slot.mediaPlaceholder} loading="lazy" />
			</div>
			<div class="ex-promo__body">
				<p class="ex-promo__why">
					<PromotedLabel />
					<span class="ex-promo__reason">{slot.reason}</span>
				</p>
				<span class="ex-owner ex-promo__owner">
					<Avatar
						image={slot.owner.avatar}
						fallbackImage={kindFallbackImage(slot.owner.kind)}
						label={slot.owner.name}
						alt=""
						size="sm"
						class="ex-owner__avatar"
					/>
					<span class="ex-owner__name">{slot.owner.name}</span>
				</span>
				<h3 class="ex-promo__title">
					<a class="ex-promo__open" href={slot.href} aria-label={`Promoted: ${slot.title}`}>
						{slot.title}
					</a>
				</h3>
				<p class="ex-promo__text">{slot.body}</p>
				<div class="ex-promo__foot">
					<span class="ex-cta" aria-hidden="true">
						<span>{slot.cta}</span>
						<Icon name="arrow-right" />
					</span>
					<Button
						label="Hide"
						severity="secondary"
						variant="text"
						size="sm"
						class="ex-promo__hide"
						data-promo-hide=""
						aria-label={`Hide promoted listing: ${slot.title}`}
					/>
				</div>
			</div>
		</article>
	);
}

function EditorialVariant({ slot }: { slot: EditorialPromo }): JSX.Element {
	return (
		<section class="ex-promo ex-promo--editorial" aria-labelledby={`ex-${slot.id}-title`}>
			<header class="ex-promo__head">
				<RailHeading id={slot.id} lead={slot.lead} tail={slot.tail} />
				<a class="ex-viewall ui-hit" href={slot.href}>
					<span>{slot.hrefLabel}</span>
					<Icon name="arrow-right" aria-hidden />
				</a>
			</header>
			<ul class="ex-promo__list" role="list">
				{slot.articles.map((a) => (
					<li key={a.id}>
						<a class="ex-promo__link" href={a.href}>
							<span class="ex-promo__glyph" aria-hidden="true">
								<Icon name="help" />
							</span>
							<span class="ex-promo__linktext">{a.title}</span>
							<span class="ex-promo__meta">{a.minutes} min</span>
						</a>
					</li>
				))}
			</ul>
		</section>
	);
}
