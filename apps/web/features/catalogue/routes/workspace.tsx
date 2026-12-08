import { define } from "@web/utils/state.ts";
import ListingWorkspace from "../islands/ListingWorkspace.island.tsx";
import CatalogueUnavailable from "../islands/CatalogueUnavailable.island.tsx";
import { ListingBody, listingStamp } from "../components/ListingBody.tsx";
import { listingPanelOf } from "../core/listing-nav.ts";
import { handler } from "./workspace-handler.ts";

export { handler };

/**
 * `/catalogue/[id]` — the item workspace (Edit · Preview · Analytics · Clients), addressed by the
 * listing's `svc-`/`prd-` slug, the same address its public `/view/[id]` page uses. Thin controller
 * (the route file re-exports it): the {@link handler} guards and reads; the page renders the
 * workspace canvas in the listing editor's swap frame (`ListingBody`, Decision #704), or says the
 * listing could not be reached (outside the frame, so a swap toward it loads the page in full).
 */
export default define.page<typeof handler>(function ListingWorkspacePage({ data, url }) {
	if (!data.listing || !data.url) {
		return <CatalogueUnavailable message={data.error ?? "We couldn't reach this listing."} />;
	}
	const stamp = listingStamp();
	return (
		<ListingBody
			stamp={stamp}
			page="workspace"
			frame={{ slug: data.listing.id, team: data.url.team, panel: listingPanelOf(url) }}
		>
			<ListingWorkspace
				key={stamp}
				initial={data.listing}
				url={data.url}
				restricted={data.restricted}
			/>
		</ListingBody>
	);
});
