import { page } from "fresh";
import type { JSX } from "preact";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { readCookies } from "@web/utils/auth-cookies.ts";
import { IS_DEV } from "@web/utils/dev.ts";
import { applyPageMeta, pageMeta } from "@features/marketing/core/seo.ts";
import { siteOrigin } from "@features/marketing/core/site-origin.ts";
import { EmptyState } from "@projective/ui/utils";
import { InlineNotice } from "@projective/ui/feedback";
import {
	parsePricingQuery,
	type PricingCatalogue,
	type PricingPlane,
} from "@projective/types/finance";
import { PricingBackendService } from "@server/services/finance/PricingBackendService.ts";
import { SubscriptionBackendService } from "@server/services/finance/SubscriptionBackendService.ts";
import {
	planeColumns,
	planeMatrix,
	planeOfCode,
	type PricingHolder,
	type PricingView,
	resolvePricingView,
} from "../core/pricing-view.ts";
import {
	parsePlanCheckoutSim,
	parsePricingSim,
	PLAN_CHECKOUT_SIM_COOKIE,
	PRICING_SIM_COOKIE,
	simulatedHolder,
} from "../core/pricing-sim.ts";
import {
	NOTICE_COPY,
	type PricingBuyer,
	pricingBuyer,
	type PricingNotice,
	pricingNotice,
} from "../core/pricing-commit.ts";
import {
	PLANE_LABELS,
	PLANE_ORDER,
	planeTabId,
	PRICING_PANEL_ID,
	PRICING_ROOT_ID,
} from "../core/pricing-ids.ts";
import { PlanColumn } from "../components/PlanColumn.tsx";
import { PlanMatrix } from "../components/PlanMatrix.tsx";
import { PricingPrinciples } from "../components/PricingPrinciples.tsx";
import PricingStyleAnchor from "../islands/PricingStyleAnchor.island.tsx";

/**
 * `/pricing` — every public plan, its price in the viewer's currency, and what it includes (SBP S6;
 * SUBSCRIPTIONS_AUDIT §4, §5; Decision #252 (A), (B), (e), (k), (l)). Lane-less, the same body for a
 * guest and a signed-in reader; a signed-in reader's held plan reads "Your plan".
 *
 * Thin controller: parse the query (`PricingQuerySchema`, never a 400), read the catalogue and the
 * plan the viewer's acting subject holds from the fat {@link PricingBackendService}, resolve the view
 * (`resolvePricingView`: plane, cycle, emphasis, address), hand the header band its facts through
 * `state.pricingBand` (`pricingHeaderFor`), and render. In development the Dev Context Switcher's
 * `pricingViewer` stands in for the held plan (`pj.dev.pricing`), never for a price.
 *
 * Buying (SBP S4): the controller also resolves the {@link PricingBuyer} — whether plans sell on this
 * host, the acting subject, and whether the viewer may bill it — so each column offers only a commit
 * the doors would let through, and the notice Stripe's return (`?checkout=success|cancelled`) or a
 * failed renewal calls for (the Dev Context Switcher's `planCheckout` forces one, `pj.dev.plan-checkout`).
 */

// #region Copy
export const PRICING_PATH = "/pricing";

export const PRICING_META = {
	title: "Pricing",
	description:
		"Plans for individuals, teams and agencies, businesses and enterprises: seats, storage, proposals and tools. The 5% service fee is the same on every plan, and Standing is earned, never bought.",
} as const;
// #endregion

// #region Controller
interface PricingPageData {
	catalogue: PricingCatalogue | null;
	view: PricingView | null;
	buyer: PricingBuyer | null;
	notice: PricingNotice | null;
}

export const handler = define.handlers({
	async GET(ctx) {
		applyPageMeta(
			ctx.state,
			pageMeta({
				title: PRICING_META.title,
				description: PRICING_META.description,
				path: PRICING_PATH,
				origin: siteOrigin(ctx.url),
			}),
		);
		const query = parsePricingQuery(ctx.url.searchParams);
		const viewer = readActor(ctx);
		const signedIn = viewer.userId.length > 0;
		const [catalogue, current] = await Promise.all([
			PricingBackendService.catalogue(signedIn ? viewer : null),
			signedIn ? PricingBackendService.current(viewer) : Promise.resolve(null),
		]);
		if (!catalogue.ok || !catalogue.data) {
			return page<PricingPageData>({ catalogue: null, view: null, buyer: null, notice: null }, {
				status: 503,
			});
		}

		const held = current?.ok ? current.data?.current ?? null : null;
		const buyer = pricingBuyer({
			open: SubscriptionBackendService.isOpen(),
			signedIn,
			current: held,
			subject: viewer.contextType === "personal" || !viewer.contextId
				? { type: "personal" }
				: held && held.audience !== "individual"
				? { type: held.audience, id: viewer.contextId }
				: null,
		});
		const notice = pricingNotice(
			ctx.url.searchParams.get("checkout"),
			held?.state ?? null,
			IS_DEV
				? noticeSim(parsePlanCheckoutSim(readCookies(ctx.req)[PLAN_CHECKOUT_SIM_COOKIE]))
				: null,
		);
		const real: PricingHolder | null = held ? { planCode: held.planCode, plane: held.plane } : null;
		const holder = IS_DEV
			? simulatedHolder(parsePricingSim(readCookies(ctx.req)[PRICING_SIM_COOKIE]), real)
			: real;
		const view = resolvePricingView(query, catalogue.data, holder);
		const targetPlane = query.target ? planeOfCode(catalogue.data, query.target) : null;

		ctx.state.pricingBand = {
			plane: view.plane,
			cycle: view.cycle,
			annual: view.annual,
			target: targetPlane ? query.target ?? null : null,
			targetPlane,
			search: view.search,
		};
		return page<PricingPageData>({ catalogue: catalogue.data, view, buyer, notice });
	},
});

/** The notice a `planCheckout` position forces, or `null` for `auto`. */
function noticeSim(sim: ReturnType<typeof parsePlanCheckoutSim>): PricingNotice | null {
	return sim === "auto" ? null : sim;
}
// #endregion

// #region Page
/** One plane's plans, grouped by audience where the plane has two (Business / Enterprise). */
function PlanePanel(
	{ catalogue, view, plane, buyer }: {
		catalogue: PricingCatalogue;
		view: PricingView;
		plane: PricingPlane;
		buyer: PricingBuyer;
	},
): JSX.Element {
	const group = catalogue.planes.find((candidate) => candidate.plane === plane);
	const columns = planeColumns(catalogue, plane);
	return (
		<section class="pricing__plane" data-plane-panel={plane} aria-label={PLANE_LABELS[plane]}>
			<ul class="pricing__columns">
				{columns.map(({ audience, plan }) => (
					<PlanColumn
						key={plan.code}
						plan={plan}
						audience={audience}
						emphasised={view.emphasis[plane] === plan.code}
						current={view.currentCode === plan.code}
						buyer={buyer}
					/>
				))}
			</ul>
			{group && group.audiences.length > 0
				? (
					<PlanMatrix
						matrix={planeMatrix(catalogue, plane)}
						planeLabel={PLANE_LABELS[plane]}
						headingId={`pricing-compare-${plane}`}
					/>
				)
				: null}
		</section>
	);
}

export default define.page<typeof handler>(function PricingPage({ data }) {
	const { catalogue, view, buyer, notice } = data;
	if (!catalogue || !view || !buyer) {
		return (
			<div class="pricing" id={PRICING_ROOT_ID}>
				<PricingStyleAnchor />
				<header class="pricing__head">
					<h1 class="pricing__title">Pricing</h1>
				</header>
				<EmptyState
					title="The plans couldn't be read just now"
					description="Please try again in a moment."
				/>
			</div>
		);
	}
	return (
		<div class="pricing" id={PRICING_ROOT_ID} data-plane={view.plane} data-cycle={view.cycle}>
			<PricingStyleAnchor />
			<header class="pricing__head">
				<h1 class="pricing__title">Pricing</h1>
				<p class="pricing__lede">
					A plan raises what you can do on Projective: seats, storage, proposals and tools. Prices
					are set in pounds and shown in your currency.
				</p>
				{notice
					? <InlineNotice align="start" class="pricing__notice" text={NOTICE_COPY[notice]} />
					: null}
			</header>
			<div
				class="pricing__plans"
				id={PRICING_PANEL_ID}
				role="tabpanel"
				aria-labelledby={planeTabId(view.plane)}
			>
				{PLANE_ORDER.map((plane) => (
					<PlanePanel
						key={plane}
						catalogue={catalogue}
						view={view}
						plane={plane}
						buyer={buyer}
					/>
				))}
			</div>
			<PricingPrinciples />
		</div>
	);
});
// #endregion
