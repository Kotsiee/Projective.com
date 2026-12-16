import { define } from "@web/utils/state.ts";
import { homeHandlers, HomeScreen } from "./HomeScreen.tsx";

/**
 * `/home/analytics`: money in flight, work in hand, Standing and 30-day series; never a 13–17 account's.
 * `?range=` (`7d` · `30d` · `90d` · `12m`) picks the cash-flow chart's window. Anything else reads as
 * `30d` and is not redirected (`loadHomeData`, Decision #680).
 */
export const handler = homeHandlers("analytics");

export default define.page<typeof handler>(function HomeAnalyticsScreen({ data }) {
	return <HomeScreen home={data.home} />;
});
