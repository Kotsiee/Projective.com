import type { JSX } from "preact";
import { ServicesGrid } from "@features/explore/components/collections/ServicesGrid.tsx";
import RowClamp from "../islands/RowClamp.island.tsx";
import { SERVICES_ANCHOR } from "../core/profile-model.ts";
import type { ServiceItem } from "../types/profile-types.ts";
import { OwnerEmptyBlock } from "./edit/OwnerEmptyBlock.tsx";

/**
 * ProfileServicesSection — a seller's active listings as their own region, rendered by the layout
 * directly ABOVE the section tabs so it is on screen whichever section is routed. The cards are the
 * SAME `ServicesGrid` `/explore` renders; the `RowClamp` island around them clamps the grid to one
 * row and offers "Show all" when more exist. Renders nothing for a buyer entity or an empty catalogue
 * — a region with a name and no rows is a placeholder, and the hero's Hire control (which lands here)
 * already falls back to the conversation when there is nothing to land on.
 *
 * A SERVER component: the listing markup never crosses the hydration boundary as data.
 *
 * The OWNER of a seller page with no listing sees the region as an invitation instead (Decision
 * #687): `List your first service`, with the Discovery Score points a first offer earns, linking to
 * the catalogue's create flow. A visitor never sees it, and neither does the owner's Visitor preview
 * (Decision #689): the region is `pf-owneronly`, which the page's mode hides.
 */
export interface ProfileServicesSectionProps {
	services: ServiceItem[];
	authed: boolean;
	/**
	 * The owner's empty-state invitation, for a seller page the viewer owns: where a first service is
	 * created and what it adds to the score. `null`/absent for a visitor, a buyer or a workspace.
	 */
	ownerEmpty?: { href: string; points?: number | null } | null;
}

export function ProfileServicesSection(
	{ services, authed, ownerEmpty }: ProfileServicesSectionProps,
): JSX.Element | null {
	const headingId = `${SERVICES_ANCHOR}-heading`;
	if (services.length === 0) {
		if (!ownerEmpty) return null;
		return (
			<section id={SERVICES_ANCHOR} class="pf-services pf-owneronly" aria-labelledby={headingId}>
				<h2 id={headingId} class="pf-h">Services</h2>
				<OwnerEmptyBlock
					icon="service"
					title="Publish your first service"
					note="Clients can hire you straight from your profile"
					points={ownerEmpty.points}
					href={ownerEmpty.href}
				/>
			</section>
		);
	}
	return (
		<section id={SERVICES_ANCHOR} class="pf-services ex" aria-labelledby={headingId}>
			<h2 id={headingId} class="pf-h">Services</h2>
			<RowClamp count={services.length} id="profile-services-grid" selector=".ui-grid">
				<ServicesGrid items={services} authed={authed} />
			</RowClamp>
		</section>
	);
}
