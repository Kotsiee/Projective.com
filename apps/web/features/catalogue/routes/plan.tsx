import { define } from "@web/utils/state.ts";
import ListingSessionPlan from "../islands/ListingSessionPlan.island.tsx";
import CatalogueUnavailable from "../islands/CatalogueUnavailable.island.tsx";
import { ListingBody, listingStamp } from "../components/ListingBody.tsx";
import { listingPanelOf } from "../core/listing-nav.ts";
import { planHandler } from "./sub-page-handler.ts";

export const handler = planHandler;

/**
 * `/catalogue/[id]/plan` — a Session's or Group Session's session plan, part of its Edit tab
 * (Decision #525). Thin controller (the route file re-exports it): the {@link handler} guards and
 * reads; the page renders the plan in the listing editor's swap frame (`ListingBody`, Decision #704),
 * or says the listing could not be reached.
 */
export default define.page<typeof handler>(function ListingPlanPage({ data, url }) {
	if (!data.listing || !data.url) {
		return <CatalogueUnavailable message={data.error ?? "We couldn't reach this listing."} />;
	}
	const stamp = listingStamp();
	return (
		<ListingBody
			stamp={stamp}
			page="plan"
			frame={{ slug: data.listing.id, team: data.url.team, panel: listingPanelOf(url) }}
		>
			<ListingSessionPlan key={stamp} initial={data.listing} url={data.url} />
		</ListingBody>
	);
});
