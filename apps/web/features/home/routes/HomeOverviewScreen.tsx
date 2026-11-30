import { define } from "@web/utils/state.ts";
import { homeHandlers, HomeScreen } from "./HomeScreen.tsx";

/** `/home` — the Overview tab: setup, what needs you, active work, the next 48 hours, the basket. */
export const handler = homeHandlers("overview");

export default define.page<typeof handler>(function HomeOverviewScreen({ data }) {
	return <HomeScreen home={data.home} />;
});
