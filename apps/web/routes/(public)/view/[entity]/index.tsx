import { page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { EntityViewPage } from "@features/view/components/EntityViewPage.tsx";
import { resolveViewPage } from "@features/view/core/view-ssr.ts";
import { withReviewViewers } from "@features/view/core/review-viewers.ts";
import { reportTargetFor } from "@features/view/core/report-target.ts";
import { readActor } from "@web/utils/api-session.ts";
import { resolveEntityCommerce } from "@features/view/core/booking-ssr.ts";
import { sessionTokenOf } from "@features/view/core/booking-actor.ts";
import { recordViewInBackground } from "@features/explore/core/record-view.ts";
import { rankingHeaders, semanticRankingFor } from "@features/explore/core/discovery-ranking.ts";
import { isRestrictedRequest } from "@web/utils/age-gate.ts";
import { guestIntentRedirect, readViewIntent } from "@features/view/core/view-intent.ts";
import { viewPageMeta } from "@features/view/core/view-canonical.ts";
import { applyPageMeta } from "@features/marketing/core/seo.ts";
import { siteOrigin } from "@features/marketing/core/site-origin.ts";

/**
 * `/view/[item_id]?type=[entity_type]` — the public standalone Entity View page (the Explore click
 * matrix target for non-profile entities, and the Search Results drawer's "Open full page"
 * destination). Thin route: resolve the composed page via the fat {@link ExploreBackendService.viewPage}
 * (no HTTP hop) + set SEO, then hand off to the polymorphic {@link EntityViewPage}. `[entity]` is the
 * item id (the segment name is historical; the value is the id). The sidebar action lane is resolved
 * separately by `viewLaneFor` in the `(public)` layout.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const signIn = guestIntentRedirect(ctx.url, !!ctx.state.isAuthenticated);
		if (signIn) return new Response(null, { status: 303, headers: { location: signIn } });
		const { view: read, status, ranking } = await resolveViewPage(
			ctx.params.entity,
			semanticRankingFor(ctx.req),
		);
		// Who may edit or reply to each review is the viewer's, joined on per request (Decision #487).
		const actor = readActor(ctx);
		const view = await withReviewViewers(read, actor);
		ctx.state.title = "Not found · Projective";
		if (view) {
			applyPageMeta(ctx.state, viewPageMeta(view.item, siteOrigin(ctx.url)));
			recordViewInBackground(ctx, view.item.id);
		}
		// The booking offer is resolved HERE, server-side: the CTA is the reason this route exists, and it
		// must be correct in the first byte rather than after a round trip that changes it under the
		// reader's cursor.
		const restricted = isRestrictedRequest(ctx.req, ctx.state.userContext);
		// The Report entry is the viewer's too, read beside the offer (T&S R2).
		const [commerce, report] = await Promise.all([
			view
				? resolveEntityCommerce(view, {
					context: ctx.state.userContext,
					handle: null,
					accessToken: sessionTokenOf(ctx),
				})
				: { offer: null },
			reportTargetFor(view, actor),
		]);
		return page({
			view,
			unavailable: status >= 500,
			authed: !!ctx.state.isAuthenticated,
			offer: commerce.offer,
			report,
			restricted,
			intent: readViewIntent(ctx.url.searchParams),
			// The page renders its own not-found / unavailable state, and the STATUS says so too — a
			// crawler or a link checker must not record a missing listing as a live 200.
		}, { status: view ? 200 : status, headers: rankingHeaders(ranking) });
	},
});

export default define.page<typeof handler>(function PublicEntityViewRoute({ data }) {
	return (
		<EntityViewPage
			view={data.view}
			unavailable={data.unavailable}
			ctx={{ scope: "explore" }}
			authed={data.authed}
			offer={data.offer}
			report={data.report}
			restricted={data.restricted}
			intent={data.intent}
		/>
	);
});
