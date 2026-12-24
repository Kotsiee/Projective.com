import type { ComponentChildren, JSX } from "preact";
import { Icon } from "@projective/ui/icons";
import { EntityCard } from "@features/explore/components/cards/EntityCard.tsx";
import { RailCell } from "@features/explore/components/RailCell.tsx";
import type { RailHeadingLevel } from "@features/explore/components/RailHeading.tsx";
import HomeRail from "@features/explore/islands/HomeRail.island.tsx";
import type { HrefContext } from "@features/explore/core/routing.ts";
import type { ExploreItem } from "@projective/types/explore";
import { type EntityGroup, groupItemsByType } from "../core/view-model.ts";

/** Props for {@link RelatedSection}. */
export interface RelatedSectionProps {
	/** Stable section id — the rail anchors and heading ids derive from it (`ex-{id}`). */
	id: string;
	title: string;
	subtitle?: string;
	items: ExploreItem[];
	ctx: HrefContext;
	authed: boolean;
	seeAllHref?: string;
}

/**
 * RelatedSection — a titled recommendation section ("More by this creator" / "Similar & recommended")
 * built from Explore's own section module: a {@link HomeRail} in its `contained` variant holding
 * server-rendered {@link RailCell}s. Renders nothing when there are no items.
 *
 * # One shelf, filtered — never a stack of single-type blocks
 *
 * The section used to fan out into one labelled block per format (capped at two), so a creator with a
 * service and a product filled two full rows, two headings and two empty right-hand halves for two
 * cards (Decision #673). Every listing card now shares ONE horizontal shelf, in
 * {@link groupItemsByType}'s order (transactional formats first), and when it holds more than one
 * format the rail's own facet chips — `All · Services · Products` — filter it in place. Items are free
 * in a rail; rows are not.
 *
 * Active projects are the one exception: their cards are sized to the rail (`ex-rail--projects`: one
 * on a phone, two on a laptop), so they cannot share a track with listing cards and keep their own
 * rail, under a level-3 heading when the shelf above has the section's title.
 */
export function RelatedSection(
	{ id, title, subtitle, items, ctx, authed, seeAllHref }: RelatedSectionProps,
): JSX.Element | null {
	if (items.length === 0) return null;
	const groups = groupItemsByType(items);
	const shelf = groups.filter((g) => g.type !== "projects");
	const projects = groups.find((g) => g.type === "projects");
	const seeAll = seeAllHref ? <SeeAll href={seeAllHref} /> : undefined;

	return (
		<div class="vw-related">
			{shelf.length > 0 && (
				<RelatedShelf
					groups={shelf}
					id={id}
					lead={title}
					subtitle={subtitle}
					href={seeAllHref}
					action={seeAll}
					level={2}
					ctx={ctx}
					authed={authed}
				/>
			)}
			{projects && (
				<RelatedShelf
					groups={[projects]}
					id={shelf.length > 0 ? `${id}-projects` : id}
					lead={shelf.length > 0 ? projects.label : title}
					subtitle={shelf.length > 0 ? undefined : subtitle}
					href={shelf.length > 0 ? undefined : seeAllHref}
					action={shelf.length > 0 ? undefined : seeAll}
					level={shelf.length > 0 ? 3 : 2}
					ctx={ctx}
					authed={authed}
				/>
			)}
		</div>
	);
}

function SeeAll({ href }: { href: string }): JSX.Element {
	return (
		<a class="ex-viewall ex-rail__action ui-hit" href={href}>
			<span>See all</span>
			<Icon name="arrow-right" aria-hidden />
		</a>
	);
}

function RelatedShelf(
	{ groups, id, lead, subtitle, href, action, level, ctx, authed }: {
		groups: EntityGroup[];
		id: string;
		lead: string;
		subtitle?: string;
		href?: string;
		action?: ComponentChildren;
		level: RailHeadingLevel;
		ctx: HrefContext;
		authed: boolean;
	},
): JSX.Element {
	const facets = groups.length > 1 ? groups.map((g) => g.type) : undefined;
	return (
		<HomeRail
			id={id}
			lead={lead}
			href={href}
			subtitle={subtitle}
			level={level}
			variant="contained"
			action={action}
			label={groups.length > 1 ? lead : groups[0].label}
			facets={facets}
			facetLabel={facets ? `Filter ${lead} by type` : undefined}
			modifier={groups[0].type === "projects" ? "ex-rail--projects" : undefined}
		>
			{groups.flatMap((group) =>
				group.items.map((item) => (
					<RailCell key={item.id} facet={facets ? group.type : undefined}>
						<EntityCard item={item} ctx={ctx} authed={authed} productLayout="fixed" />
					</RailCell>
				))
			)}
		</HomeRail>
	);
}
