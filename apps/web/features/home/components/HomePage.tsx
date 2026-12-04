import type { HomeViewModel } from "@projective/types/home";
import ProjectNoticeHost from "@features/projects/islands/ProjectNoticeHost.island.tsx";
import type { IconName } from "@projective/ui/icons";
import HomeDockTabs from "../islands/HomeDockTabs.island.tsx";
import HomeStyleAnchor from "../islands/HomeStyleAnchor.island.tsx";
import { homeTabs } from "../core/home-view.ts";
import { HomeActivityView } from "./HomeActivityView.tsx";
import { HomeAnalyticsView } from "./HomeAnalyticsView.tsx";
import { HomeBand } from "./HomeBand.tsx";
import { HomeOverviewView } from "./HomeOverviewView.tsx";

const TAB_ICON: Readonly<Record<string, IconName>> = {
	overview: "dashboard",
	analytics: "analytics",
	activity: "history",
};

/**
 * HomePage — the signed-in command center, one page per tab (Decision #633): the shared band, the
 * page tabs, then the tab's own view, all drawn from the one `HomeViewModel` the server resolved. The
 * tabs are the page's own child so they can dock under the top bar for the whole scroll (Decision
 * #680). The stylesheet carrier and the notice host (the dashboard guard's `?notice=`) are mounted on
 * every tab and every state.
 */
export function HomePage({ home }: { home: HomeViewModel }) {
	return (
		<div class="home" data-tab={home.tab} data-kind={home.context.kind}>
			<HomeStyleAnchor />
			<HomeBand home={home} />
			<HomeDockTabs
				activeKey={home.tab}
				items={homeTabs(home.context.kind, home.tab).map((tab) => ({
					key: tab.key,
					label: tab.label,
					href: tab.href,
					icon: TAB_ICON[tab.key] ?? "dashboard",
				}))}
			/>
			{home.tab === "overview"
				? <HomeOverviewView home={home} />
				: home.tab === "analytics"
				? <HomeAnalyticsView home={home} />
				: <HomeActivityView home={home} />}
			<ProjectNoticeHost />
		</div>
	);
}
