import type { HomeViewModel } from "@projective/types/home";
import ProjectNoticeHost from "@features/projects/islands/ProjectNoticeHost.island.tsx";
import HomeStyleAnchor from "../islands/HomeStyleAnchor.island.tsx";
import { HomeActivityView } from "./HomeActivityView.tsx";
import { HomeAnalyticsView } from "./HomeAnalyticsView.tsx";
import { HomeBand } from "./HomeBand.tsx";
import { HomeOverviewView } from "./HomeOverviewView.tsx";

/**
 * HomePage — the signed-in command center, one page per tab (Decision #633): the shared band, then the
 * tab's own view, all drawn from the one `HomeViewModel` the server resolved. The stylesheet carrier
 * and the notice host (the dashboard guard's `?notice=`) are mounted on every tab and every state.
 */
export function HomePage({ home }: { home: HomeViewModel }) {
	return (
		<div class="home" data-tab={home.tab} data-kind={home.context.kind}>
			<HomeStyleAnchor />
			<HomeBand home={home} />
			{home.tab === "overview"
				? <HomeOverviewView home={home} />
				: home.tab === "analytics"
				? <HomeAnalyticsView home={home} />
				: <HomeActivityView home={home} />}
			<ProjectNoticeHost />
		</div>
	);
}
