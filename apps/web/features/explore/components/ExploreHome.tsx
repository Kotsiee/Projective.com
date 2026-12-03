import type { JSX } from "preact";
import { ExploreHomeHeader } from "./ExploreHomeHeader.tsx";
import { ServiceCard } from "./cards/ServiceCard.tsx";
import { ProductCard } from "./cards/ProductCard.tsx";
import { ProjectCard } from "./cards/ProjectCard.tsx";
import { ProfileCard } from "./cards/ProfileCard.tsx";
import { ArticleCard } from "./cards/ArticleCard.tsx";
import { PromoSlot } from "./promos/PromoSlot.tsx";
import { DiscoveryRails } from "./DiscoveryRails.tsx";
import { HomeGrid } from "./HomeGrid.tsx";
import { RailCell as Cell } from "./RailCell.tsx";
import ContinueRail from "../islands/ContinueRail.island.tsx";
import HomeRail from "../islands/HomeRail.island.tsx";
import PromoGate from "../islands/PromoGate.island.tsx";
import { HOME_SECTIONS } from "../core/home-model.ts";
import { promosAfter, promotedInRail } from "../core/promo-model.ts";
import type {
	ArticleItem,
	HomeFeed,
	ProductItem,
	PromoAnchor,
	PromoSlot as PromoSlotModel,
} from "../types/explore-types.ts";

/**
 * ExploreHome — the State A discovery feed (no active query).
 *
 * Two blocks, and the split is the whole layout:
 *
 * **The fold** is the hero: the search a reader can act on without scrolling. A guest — for whom this
 * is the front page `/` (Decision #349) — gets the full-height gateway on the page canvas
 * (`ex-hero--gateway`, Decision #350); the signed-in frame keeps it at its content height. There is
 * no separate
 * Recommended block: the rails below already lead with the ranked work (the discovery rails, then
 * each section in the scoring engine's order).
 *
 * **The body** is a stack of horizontal rails, one idiom repeated: a two-tone heading, a scroll
 * progress separator, paging arrows, and a drag-scrollable row of equal-height cards. Every section
 * is the same module with different children, so the reader learns the interaction once.
 *
 * The presentation this replaces was a set of fill grids, a masonry and a list — a different shape
 * per entity, which meant a different scan pattern per section and a page that ran to nearly 9,000px.
 *
 * Every card stays a SERVER component, passed into the rail islands as children, so the first byte
 * carries the content and the islands carry only the gesture.
 *
 * The body opens with the discovery rails ({@link DiscoveryRails}): the viewer's own, composed under
 * their token, then the shared Trending rail.
 *
 * Promos are one {@link PromoSlot} in three variants, all on the rails' measure. A promoted placement
 * is a labelled two-cell featured cell at the head of the rail it belongs to, BESIDE the rail's own
 * cells, which stay exactly as ranked — the promoted listing keeps its organic cell too (Decision
 * #454); conversion and editorial slots follow the section their `after` names, and the conversion
 * slots pass through {@link PromoGate} for their audience and the device's dismissals. The conversion
 * slots are three banner formats spaced down the scroll (Decision #669): a buyer's escrow `proof` after
 * Services, a would-be seller's `photo` after Freelancers, and the `split` fork after Articles.
 *
 * One consequence worth naming: Businesses and Individuals have no dedicated body sections. They are
 * reachable from the freelancers-and-teams rail, the header's Explore megamenu and the footer.
 */
export function ExploreHome(
	{ feed, authed = false, viewerFreelancer = false, viewerRestricted = false }: {
		feed: HomeFeed;
		authed?: boolean;
		/** Whether the viewer can already sell — withholds the freelancer banner ("Offer your skills"). */
		viewerFreelancer?: boolean;
		/** Whether the viewer is a restricted (13–17) account — withholds the same slot. */
		viewerRestricted?: boolean;
	},
): JSX.Element {
	const promotedServices = promotedInRail(feed.promos, "services");
	const promotedProducts = promotedInRail(feed.promos, "products");
	const after = (anchor: PromoAnchor) => (
		<Promos
			slots={promosAfter(feed.promos, anchor)}
			authed={authed}
			viewerFreelancer={viewerFreelancer}
			viewerRestricted={viewerRestricted}
		/>
	);

	return (
		<>
			<div class="ex-fold">
				<ExploreHomeHeader gateway={!authed} prompts={feed.prompts} />
			</div>

			<div class="ex-shelves">
				<div class="ex-home">
					{
						/* Client-only by necessity — the history it reads is per-device `localStorage`, so this
					    renders nothing at all until it has hydrated and found something. See the island. */
					}
					<section class="ex-home__section" data-shelf="continue">
						<ContinueRail authed={authed} />
					</section>

					<DiscoveryRails feed={feed} authed={authed} />

					<Section def={HOME_SECTIONS.services}>
						{[
							...promotedServices.map((slot) => (
								<Cell featured key={slot.id}>
									<PromoSlot slot={slot} />
								</Cell>
							)),
							...feed.services.map((s) => (
								<Cell key={s.id}>
									<ServiceCard item={s} authed={authed} />
								</Cell>
							)),
						]}
					</Section>

					{after("services")}

					<Section def={HOME_SECTIONS.freelancers}>
						{[...feed.freelancers, ...feed.teams].map((p) => (
							<Cell key={p.id}>
								<ProfileCard item={p} authed={authed} />
							</Cell>
						))}
					</Section>

					{after("freelancers")}

					{
						/*
						 * Projects are the one section laid out as a GRID rather than a rail. A project card has
						 * no media, so its height is predictable, and a brief is something a reader compares
						 * against its neighbours rather than browses past — four of them visible at once beats
						 * four with two behind a gesture. Capped at four so the block is a full 2×2 with no
						 * ragged final row; "See all" on the heading carries the rest.
						 */
					}
					<div class="ex-home__section" data-shelf="projects">
						<HomeGrid
							id={HOME_SECTIONS.projects.id}
							lead={HOME_SECTIONS.projects.lead}
							tail={HOME_SECTIONS.projects.tail}
							href={HOME_SECTIONS.projects.href}
						>
							{feed.projects.slice(0, 4).map((p) => (
								<div class="ex-rail__gridcell" role="listitem" key={p.id}>
									<ProjectCard item={p} authed={authed} />
								</div>
							))}
						</HomeGrid>
					</div>

					{after("projects")}

					<Section
						def={HOME_SECTIONS.products}
						facets={productFacets(feed.products)}
						facetLabel="Product categories"
					>
						{[
							...promotedProducts.map((slot) => (
								<Cell featured key={slot.id}>
									<PromoSlot slot={slot} />
								</Cell>
							)),
							...feed.products.map((p) => (
								<Cell key={p.id} facet={p.category}>
									<ProductCard item={p} authed={authed} layout="fixed" />
								</Cell>
							)),
						]}
					</Section>

					{after("products")}

					<Section
						def={HOME_SECTIONS.articles}
						search
						searchPlaceholder="Search guides…"
					>
						{feed.articles.map((a: ArticleItem) => (
							<Cell key={a.id}>
								<ArticleCard item={a} orientation="grid" authed={authed} />
							</Cell>
						))}
					</Section>

					{after("articles")}
				</div>
			</div>
		</>
	);
}

/**
 * The conversion and editorial slots after one section, each on the rails' measure. Conversion slots
 * — the three banners of Decision #669 — go through {@link PromoGate}, which owns their section so a
 * withheld slot leaves no empty gap.
 */
function Promos(
	{ slots, authed, viewerFreelancer, viewerRestricted }: {
		slots: PromoSlotModel[];
		authed: boolean;
		viewerFreelancer: boolean;
		viewerRestricted: boolean;
	},
): JSX.Element {
	return (
		<>
			{slots.map((slot) =>
				slot.variant === "cta"
					? (
						<PromoGate
							key={slot.id}
							id={slot.id}
							title={slot.title}
							format={slot.format}
							audience={slot.audience}
							dismissible={slot.dismissible}
							viewerFreelancer={viewerFreelancer}
							viewerRestricted={viewerRestricted}
						>
							<PromoSlot slot={slot} authed={authed} />
						</PromoGate>
					)
					: (
						<div class="ex-home__section ex-home__section--promo" key={slot.id}>
							<PromoSlot slot={slot} />
						</div>
					)
			)}
		</>
	);
}

/** The distinct product categories in a rail, in first-seen order — the rail's filter chips. */
function productFacets(items: ProductItem[]): string[] {
	return [...new Set(items.map((p) => p.category).filter((c) => !!c))];
}

/** One body section — the shared rail module, measured and padded to the page's container. */
function Section(
	{ def, search = false, searchPlaceholder, facets, facetLabel, children }: {
		def: { id: string; lead: string; tail: string; href: string };
		search?: boolean;
		searchPlaceholder?: string;
		facets?: string[];
		facetLabel?: string;
		children: JSX.Element[];
	},
): JSX.Element {
	return (
		<div class="ex-home__section" data-shelf={def.id}>
			<HomeRail
				id={def.id}
				lead={def.lead}
				tail={def.tail}
				href={def.href}
				search={search}
				searchPlaceholder={searchPlaceholder}
				searchCategory="articles"
				facets={facets}
				facetLabel={facetLabel}
			>
				{children}
			</HomeRail>
		</div>
	);
}
