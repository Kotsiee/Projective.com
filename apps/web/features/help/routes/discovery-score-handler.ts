import { page } from "@projective/render";
import { HelpCentreSearchQuerySchema } from "@projective/types/editorial";
import { define } from "@web/utils/state.ts";
import { applyPageMeta, pageMeta } from "@features/marketing/core/seo.ts";
import { siteOrigin } from "@features/marketing/core/site-origin.ts";
import { SCORE_HELP_PATH } from "@features/discovery/core/score-help.ts";
import {
	SCORE_GUIDE_LEAD,
	SCORE_GUIDE_TITLE,
	type ScoreGuide,
	scoreGuide,
} from "../score/core/score-guide.ts";

/**
 * `/help/discovery-score`'s handler (Decision #716), kept apart from the page so it loads without an
 * island (the help centre's pattern). The page is static platform copy over the scores' own
 * constants, so there is nothing to read: it builds the guide, sets the `<head>` on the site's
 * public origin, and honours `?q=` the way every help page does (it opens the search overlay, and a
 * page carrying it is `noindex`).
 */

// #region Page data
/** What the page renders. */
export interface ScoreGuidePageData {
	guide: ScoreGuide;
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
				title: SCORE_GUIDE_TITLE,
				description: SCORE_GUIDE_LEAD,
				path: SCORE_HELP_PATH,
				origin: siteOrigin(ctx.url),
				noindex: query !== undefined,
			}),
		);
		return page<ScoreGuidePageData>({
			guide: scoreGuide(),
			query,
			signedIn: ctx.state.isAuthenticated === true,
		});
	},
});
