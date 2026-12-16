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
 * `/[handle]/view/[item_id]?type=[entity_type]` — the profile-scoped Entity View page. This is the
 * Explore click-matrix target for items opened FROM a profile page (vs the public `/view/[id]`). Same
 * polymorphic {@link EntityViewPage}, rendered inside the `[handle]` profile shell with the sidebar
 * action lane (resolved by `viewLaneFor` in the `[handle]` layout) and back links honouring the handle.
 * Its canonical is the public `/view/:slug` (Decision #452), so the listing is indexed once.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const signIn = guestIntentRedirect(ctx.url, !!ctx.state.isAuthenticated);
		if (signIn) return new Response(null, { status: 303, headers: { location: signIn } });
		const { view: read, status, ranking } = await resolveViewPage(
			ctx.params.item,
			semanticRankingFor(ctx.req),
		);
		// Who may edit or reply to each review is the viewer's, joined on per request (Decision #487).
		const actor = readActor(ctx);
		const view = await withReviewViewers(read, actor);
		ctx.state.title = "Not found · Projective";
		if (view) {
			applyPageMeta(ctx.state, viewPageMeta(view.item, siteOrigin(ctx.url)));
			ctx.state.title = `${view.item.title} · ${ctx.params.handle}`;
			recordViewInBackground(ctx, view.item.id);
		}
		const restricted = isRestrictedRequest(ctx.req, ctx.state.userContext);
		// The Report entry is the viewer's too, read beside the offer (T&S R2).
		const [commerce, report] = await Promise.all([
			view
				? resolveEntityCommerce(view, {
					context: ctx.state.userContext,
					handle: ctx.params.handle,
					accessToken: sessionTokenOf(ctx),
				})
				: { offer: null },
			reportTargetFor(view, actor),
		]);
		return page({
			view,
			unavailable: status >= 500,
			handle: ctx.params.handle,
			authed: !!ctx.state.isAuthenticated,
			offer: commerce.offer,
			report,
			restricted,
			intent: readViewIntent(ctx.url.searchParams),
		}, { status: view ? 200 : status, headers: rankingHeaders(ranking) });
	},
});

export default define.page<typeof handler>(function ProfileEntityViewPage({ data }) {
	return (
		<EntityViewPage
			view={data.view}
			unavailable={data.unavailable}
			ctx={{ scope: "profile", handle: data.handle }}
			authed={data.authed}
			offer={data.offer}
			report={data.report}
			restricted={data.restricted}
			intent={data.intent}
		/>
	);
});
