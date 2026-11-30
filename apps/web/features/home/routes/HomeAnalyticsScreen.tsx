import { define } from "@web/utils/state.ts";
import { homeHandlers, HomeScreen } from "./HomeScreen.tsx";

/** `/home/analytics` — money in flight, workload, Standing and 30-day series; never a 13–17 account's. */
export const handler = homeHandlers("analytics");

export default define.page<typeof handler>(function HomeAnalyticsScreen({ data }) {
	return <HomeScreen home={data.home} />;
});
