import { define } from "@web/utils/state.ts";
import { homeHandlers, HomeScreen } from "./HomeScreen.tsx";

/** `/home/activity` — the acting principal's event stream, newest first; `?before=` pages it. */
export const handler = homeHandlers("activity");

export default define.page<typeof handler>(function HomeActivityScreen({ data }) {
	return <HomeScreen home={data.home} />;
});
