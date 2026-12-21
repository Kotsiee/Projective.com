import type { JSX } from "preact";
import { LaneRow, type MenuItem } from "@projective/ui/navigation";
import { LaneRowMenu } from "@web/components/LaneRowMenu.tsx";
import { Icon } from "@projective/ui/icons";
import { statusMeta } from "../core/catalogue-model.ts";
import type { ListingSummary } from "../types/catalogue-types.ts";

/**
 * ListingLaneRow — one listing in the `/catalogue*` lane, on the shared `LaneRow`: a round cover
 * thumbnail (or the kind glyph), the title, and one meta line of its status and whether it is promoted.
 * A listing that needs the seller carries a dot, whose words are in the row's tooltip and accessible
 * name. It links to the workspace and marks the one on the page. Its kebab and its right-click open the
 * listing's one menu (`core/listing-menu.ts`).
 */
export interface ListingLaneRowProps {
	listing: ListingSummary;
	href: string;
	active: boolean;
	/** The rows of its menu. */
	menu: () => MenuItem[];
}

export function ListingLaneRow(
	{ listing, href, active, menu }: ListingLaneRowProps,
): JSX.Element {
	const facts = [statusMeta(listing.status).label, listing.promoted ? "Promoted" : null];
	return (
		<LaneRowMenu label={listing.title} model={menu}>
			<LaneRow
				label={listing.title}
				subtitle={facts.filter(Boolean).join(" · ")}
				leading={
					<span class="cat-lrow__face">
						{listing.cover
							? <img class="cat-lrow__thumb" src={listing.cover} alt="" loading="lazy" />
							: <Icon name={listing.kind === "service" ? "service" : "box"} />}
					</span>
				}
				dot={listing.needsAttention}
				hint={listing.needsAttention ? "Needs attention" : undefined}
				href={href}
				current={active}
			/>
		</LaneRowMenu>
	);
}
