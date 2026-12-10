import { define } from "@web/utils/state.ts";
import { ScoreGuidePage } from "../score/components/ScoreGuidePage.tsx";
import { handler, type ScoreGuidePageData } from "./discovery-score-handler.ts";

/**
 * `/help/discovery-score` (Decision #716), re-exported by `routes/(public)/help/discovery-score.tsx`:
 * how the Discovery and Readiness Scores are earned. A static route, so it wins over the help
 * centre's `[...path]` catch-all, and `discovery-score` is reserved as a help slug.
 */
export { handler };

export default define.page<typeof handler>(function ScoreGuideRoute({ data }) {
	const { guide, query, signedIn } = data as ScoreGuidePageData;
	return <ScoreGuidePage guide={guide} query={query} signedIn={signedIn} />;
});
