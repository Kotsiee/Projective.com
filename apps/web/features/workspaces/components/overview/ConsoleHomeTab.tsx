import type { JSX } from "preact";
import type { HomeTab, HomeViewModel } from "@projective/types/home";
import { type WorkspaceDetail, workspaceHref } from "@projective/types/workspace";
import type { IconName } from "@projective/ui/icons";
import { HomeAnalyticsView } from "@features/home/components/HomeAnalyticsView.tsx";
import { HomeActivityView } from "@features/home/components/HomeActivityView.tsx";
import { HomeTabPathContext } from "@features/home/core/home-nav.ts";
import { TAB_LABEL } from "@features/home/core/home-view.ts";
import HomeStyleAnchor from "@features/home/islands/HomeStyleAnchor.island.tsx";
import HomeDockTabs from "@features/home/islands/HomeDockTabs.island.tsx";
import { mayViewModule } from "../../core/module-registry.tsx";
import { ConsoleHero, ConsoleOverview } from "./ConsoleOverview.tsx";

/**
 * ConsoleHomeTab — the console's Overview, Analytics and Activity tabs (Decisions #713, #715): `/home`'s
 * own page over the entity's view model (`loadEntityHomeData`), so the console and `/home` acting as
 * the entity are one implementation in two hosts.
 *
 * The page carries its own head, exactly as `/home` does — the hero with its full-width top bar, then
 * the docking Overview · Analytics · Activity tab bar with Settings at its inline end (Decision #718) — and the middle nav draws no header band over it
 * (`BANDLESS_MODULES`). Profile is not a tab: it is its own lane row. Every link inside a tab (a
 * chart's range, a filter, the next page) leads to the console's tabs, never to `/home`.
 */

/** The console's address for each home tab. */
export function consoleTabPaths(
	ws: Pick<WorkspaceDetail, "kind" | "handle">,
): Readonly<Record<HomeTab, string>> {
	return {
		overview: workspaceHref(ws.kind, ws.handle),
		analytics: workspaceHref(ws.kind, ws.handle, "analytics"),
		activity: workspaceHref(ws.kind, ws.handle, "activity"),
	};
}

const TAB_ICON: Readonly<Record<HomeTab, IconName>> = {
	overview: "dashboard",
	analytics: "analytics",
	activity: "history",
};

/** The tabs this viewer may open, in `/home`'s order (Analytics needs `view_analytics`). */
export function consoleTabs(
	ws: Pick<WorkspaceDetail, "kind" | "handle" | "viewerCapabilities">,
): { key: HomeTab; label: string; href: string; icon: IconName }[] {
	const paths = consoleTabPaths(ws);
	return (["overview", "analytics", "activity"] as const)
		.filter((key) => mayViewModule(key, ws.kind, ws.viewerCapabilities))
		.map((key) => ({ key, label: TAB_LABEL[key], href: paths[key], icon: TAB_ICON[key] }));
}

export interface ConsoleHomeTabProps {
	workspace: WorkspaceDetail;
	home: HomeViewModel;
}

/** One home tab, in the console: the hero, the tabs, then the tab's view. */
export function ConsoleHomeTab({ workspace, home }: ConsoleHomeTabProps): JSX.Element {
	return (
		<HomeTabPathContext.Provider value={consoleTabPaths(workspace)}>
			<div class="home wsp-home" data-kind={home.context.kind}>
				<HomeStyleAnchor />
				<ConsoleHero ws={workspace} home={home} />
				<HomeDockTabs
					label={`${workspace.name} pages`}
					activeKey={home.tab}
					items={consoleTabs(workspace)}
					clientNav={false}
					settingsHref={mayViewModule("settings", workspace.kind, workspace.viewerCapabilities)
						? workspaceHref(workspace.kind, workspace.handle, "settings")
						: null}
				/>
				{home.tab === "overview"
					? <ConsoleOverview workspace={workspace} home={home} />
					: home.tab === "analytics"
					? <HomeAnalyticsView home={home} />
					: <HomeActivityView home={home} />}
			</div>
		</HomeTabPathContext.Provider>
	);
}
