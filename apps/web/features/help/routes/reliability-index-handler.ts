import { page } from "@projective/render";
import { HelpCentreSearchQuerySchema } from "@projective/types/editorial";
import { define } from "@web/utils/state.ts";
import { applyPageMeta, pageMeta } from "@features/marketing/core/seo.ts";
import { siteOrigin } from "@features/marketing/core/site-origin.ts";
import {
	RELIABILITY_GUIDE_LEAD,
	RELIABILITY_GUIDE_TITLE,
	type ReliabilityGuide,
	reliabilityGuide,
} from "../reliability/core/reliability-guide.ts";
import { RELIABILITY_HELP_PATH } from "../reliability/core/reliability-help.ts";

/**
 * `/help/reliability-index`'s handler (Decision #767), kept apart from the page so it loads without an
 * island (the help centre's pattern). Static platform copy over the index's own constants, so there is
 * nothing to read; `?q=` is honoured the way every help page does, and a searched page is `noindex`.
 */

// #region Page data
/** What the page renders. */
export interface ReliabilityGuidePageData {
	guide: ReliabilityGuide;
	/** The `?q=` the page was requested with, when it carried one. */
	query?: string;
	signedIn: boolean;
}
// #endregion

export const handler = define.handlers({
	GET(ctx) {
		const query = ctx.url.searchParams.has("q")
			? HelpCentreSearchQuerySchema.parse({ q: ctx.url.searchParams.get("q") ?? "" }).q
			: undefined;
		applyPageMeta(
			ctx.state,
			pageMeta({
				title: RELIABILITY_GUIDE_TITLE,
				description: RELIABILITY_GUIDE_LEAD,
				path: RELIABILITY_HELP_PATH,
				origin: siteOrigin(ctx.url),
				noindex: query !== undefined,
			}),
		);
		return page<ReliabilityGuidePageData>({
			guide: reliabilityGuide(),
			query,
			signedIn: ctx.state.isAuthenticated === true,
		});
	},
});
