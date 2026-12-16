import type { HomeViewModel } from "@projective/types/home";
import ProjectNoticeHost from "@features/projects/islands/ProjectNoticeHost.island.tsx";
import type { IconName } from "@projective/ui/icons";
import HomeDockTabs from "../islands/HomeDockTabs.island.tsx";
import HomeStyleAnchor from "../islands/HomeStyleAnchor.island.tsx";
import { homeStamp } from "../core/home-nav.ts";
import { homeTabs } from "../core/home-view.ts";
import { HomeActivityView } from "./HomeActivityView.tsx";
import { HomeAnalyticsView } from "./HomeAnalyticsView.tsx";
import { HomeBand } from "./HomeBand.tsx";
import { HomeBody } from "./HomeBody.tsx";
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
 *
 * Moving between tabs swaps only the body in place (Decision #704): the view sits in `HomeBody`'s
 * `home-body` partial, while the band, the tabs and the notice host persist. Every render takes a fresh
 * stamp, which keys the islands inside the body.
 */
export function HomePage({ home }: { home: HomeViewModel }) {
	const seller = home.context.persona === "freelancer" && home.context.kind !== "restricted";
	return (
		<div class="home" data-kind={home.context.kind}>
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
				settingsHref={home.header.links.settings}
			/>
			<HomeBody
				stamp={homeStamp()}
				tab={home.tab}
				seller={seller}
				person={home.context.kind === "personal"}
			>
				{home.tab === "overview"
					? <HomeOverviewView home={home} />
					: home.tab === "analytics"
					? <HomeAnalyticsView home={home} />
					: <HomeActivityView home={home} />}
			</HomeBody>
			<ProjectNoticeHost />
		</div>
	);
}
