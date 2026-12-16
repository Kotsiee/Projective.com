import { define } from "@web/utils/state.ts";
import { ReliabilityGuidePage } from "../reliability/components/ReliabilityGuidePage.tsx";
import { handler, type ReliabilityGuidePageData } from "./reliability-index-handler.ts";

/**
 * `/help/reliability-index` (Decision #767), re-exported by
 * `routes/(public)/help/reliability-index.tsx`: how the Reliability Index is worked out. A static route,
 * so it wins over the help centre's `[...path]` catch-all, and `reliability-index` is reserved as a help
 * slug.
 */
export { handler };

export default define.page<typeof handler>(function ReliabilityGuideRoute({ data }) {
	const { guide, query, signedIn } = data as ReliabilityGuidePageData;
	return <ReliabilityGuidePage guide={guide} query={query} signedIn={signedIn} />;
});
