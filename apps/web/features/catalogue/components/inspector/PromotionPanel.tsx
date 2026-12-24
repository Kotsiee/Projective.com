import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import { Button, NumberInput, SelectButton } from "@projective/ui/fields";
import { HintPopover } from "@projective/ui/feedback";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import {
	type ListingPromotion,
	type ListingPromotionFlight,
	PROMOTION_SURFACE_LABEL,
	type PromotionFunding,
	PromotionFundingSchema,
	PromotionSurfaceSchema,
} from "@projective/types/catalogue";
import {
	endPromotion,
	loadPromotion,
	promotionBusy,
	promotionClicks,
	promotionError,
	promotionFunding,
	promotionState,
	promotionSurface,
	promotionView,
	startPromotion,
	watchPromotionSim,
} from "../../core/promotion-store.ts";
import {
	canEverPromote,
	chosenOf,
	clicksToBuy,
	flightFigures,
	flightStatusNote,
	offersChoice,
	PROMOTION_FUNDING_LABEL,
	promotionEndLabel,
	promotionOfferNote,
	showsLastFlight,
} from "../../core/promotion-model.ts";

/**
 * PromotionPanel — the listing workspace's Promote control (Decisions #454, #770): a promotion from the
 * seller's plan or Standing, clicks they buy, or one that costs a share of what it sells, started or
 * stopped, with what it has delivered while it runs and the reason it cannot start when it cannot. Unboxed
 * rows under the live card; a choice is offered only when there is more than one thing to choose.
 *
 * **A seller with no way to promote sees no section at all** (Decision #777, `canEverPromote`): no plan
 * that includes promotion, no Standing that earns one, nothing for sale and no flight open. The rail is
 * for what this seller can do to this listing, and a heading over a sentence about a plan they do not
 * have was an upsell in the middle of their work. Nothing renders while the state is still being read
 * either, so such a seller never sees the section appear and vanish. A seller who can promote but is
 * held back by the record, a cooldown or a wait still sees the section and the reason, because those
 * are about this listing and they pass.
 */
export function PromotionPanel(props: { slug: string; idBase: string }): JSX.Element | null {
	useEffect(() => {
		void loadPromotion(props.slug);
	}, [props.slug]);
	useEffect(() => watchPromotionSim(), []);

	const headingId = `cat-ws-promo-${props.idBase}-h`;
	const view = promotionView.value;
	const state = promotionState.value;
	const busy = promotionBusy.value;
	const error = promotionError.value;

	if ((state === null && !error) || (view && !canEverPromote(view))) return null;

	return (
		<section class="cat-ws-promo" aria-labelledby={headingId} aria-busy={busy || undefined}>
			<div class="cat-ws-promo__head">
				<h2 class="cat-ws-promo__title" id={headingId}>Promotion</h2>
				<HintPopover label="About promotion">
					This listing gets its own slot, labelled “Promoted”, on searches it matches. It never
					changes its ranking and is never shown to under-18s. It runs until enough people click it:
					one click a week each, and none from you, your team or anyone signed out. You and your
					team won't see it.
				</HintPopover>
			</div>

			{state?.kind === "unpublished" && (
				<p class="cat-ws-promo__text">Publish this listing to promote it.</p>
			)}

			{state?.kind === "not_entitled" && (
				<p class="cat-ws-promo__text">No promotion is open to this listing right now.</p>
			)}

			{state?.kind === "quality" && (
				<p class="cat-ws-promo__text">
					Promotions need a stronger record of finished work delivered on time. Ranking and sales
					aren't affected.
				</p>
			)}

			{state?.kind === "cooldown" && (
				<p class="cat-ws-promo__text">
					Promoted recently. You can promote it again from{" "}
					<Figure>{promotionEndLabel(state.until)}</Figure>.
				</p>
			)}

			{state?.kind === "plan_wait" && (
				<p class="cat-ws-promo__text">
					Your plan's next promotion is free from{" "}
					<Figure>{promotionEndLabel(state.availableAt)}</Figure>.
				</p>
			)}

			{state?.kind === "earned_used" && (
				<p class="cat-ws-promo__text">
					You've used the{" "}
					{state.earned.perQuarter === 1 ? "promotion" : `${state.earned.perQuarter} promotions`}
					{" "}
					your Standing earned this quarter. More from{" "}
					<Figure>{promotionEndLabel(state.earned.renewsAt)}</Figure>.
				</p>
			)}

			{state?.kind === "elsewhere" && (
				<p class="cat-ws-promo__text">
					Your promotion is in use on {state.elsewhere.slug
						? <a href={`/catalogue/${state.elsewhere.slug}`}>{state.elsewhere.title}</a>
						: state.elsewhere.title}. It ends by{" "}
					<Figure>{promotionEndLabel(state.elsewhere.endsAt)}</Figure>.
				</p>
			)}

			{state?.kind === "running" && (
				<RunningFlight flight={state.flight} slug={props.slug} busy={busy} />
			)}

			{view && state?.kind === "available" && (
				<PromotionOffer
					view={view}
					funding={state.funding}
					slug={props.slug}
					idBase={props.idBase}
					busy={busy}
				/>
			)}

			{view && state && showsLastFlight(view, state) && view.last && (
				<p class="cat-ws-promo__text">
					Last promotion: <Figure>{flightFigures(view.last).join(" · ")}</Figure>
				</p>
			)}

			{error && <p class="cat-ws-promo__error" role="alert">{error}</p>}
		</section>
	);
}

function Figure(props: { children: string }): JSX.Element {
	const mask = useMaskFigures();
	return <span class="cat-ws-promo__figure">{mask(props.children)}</span>;
}

function RunningFlight(
	{ flight, slug, busy }: { flight: ListingPromotionFlight; slug: string; busy: boolean },
): JSX.Element {
	return (
		<>
			<p class="cat-ws-promo__text">
				{flightStatusNote(flight, PROMOTION_SURFACE_LABEL[flight.surface])}
			</p>
			{flight.state !== "queued" && (
				<p class="cat-ws-promo__text">
					<Figure>{flightFigures(flight).join(" · ")}</Figure>
				</p>
			)}
			<Button
				label={flight.state === "queued" ? "Cancel promotion" : "Stop promotion"}
				severity="neutral"
				variant="outlined"
				size="sm"
				aria-busy={busy}
				onClick={() => void endPromotion(slug)}
			/>
		</>
	);
}

function PromotionOffer(
	{ view, funding: offered, slug, idBase, busy }: {
		view: ListingPromotion;
		funding: readonly PromotionFunding[];
		slug: string;
		idBase: string;
		busy: boolean;
	},
): JSX.Element {
	const mask = useMaskFigures();
	const funding = chosenOf(offered, promotionFunding.value);
	const surface = chosenOf(view.surfaces, promotionSurface.value);
	const clicks = view.paid ? clicksToBuy(view.paid, promotionClicks.value) : 0;
	const clicksId = `cat-ws-promo-${idBase}-clicks`;

	return (
		<>
			{offersChoice(offered) && (
				<SelectButton
					options={offered.map((value) => ({ value, label: PROMOTION_FUNDING_LABEL[value] }))}
					value={funding}
					onValueChange={(v) => {
						const parsed = PromotionFundingSchema.safeParse(v);
						if (parsed.success) promotionFunding.value = parsed.data;
					}}
					aria-label="How to pay"
				/>
			)}
			{offersChoice(view.surfaces) && (
				<SelectButton
					options={view.surfaces.map((value) => ({ value, label: PROMOTION_SURFACE_LABEL[value] }))}
					value={surface}
					onValueChange={(v) => {
						const parsed = PromotionSurfaceSchema.safeParse(v);
						if (parsed.success) promotionSurface.value = parsed.data;
					}}
					aria-label="Where to promote"
				/>
			)}
			{funding === "paid" && view.paid && (
				<div class="cat-ws-promo__clicks">
					<label class="cat-ws-promo__text" for={clicksId}>Clicks to buy</label>
					<NumberInput
						id={clicksId}
						value={clicks}
						min={view.paid.minClicks}
						max={view.paid.maxClicks}
						step={10}
						maxFractionDigits={0}
						onValueChange={(n) => {
							promotionClicks.value = n ?? null;
						}}
					/>
				</div>
			)}
			<p class="cat-ws-promo__text">{mask(promotionOfferNote(view, funding, clicks))}</p>
			<Button
				label="Promote"
				size="sm"
				aria-busy={busy}
				onClick={() => void startPromotion(slug)}
			/>
		</>
	);
}
