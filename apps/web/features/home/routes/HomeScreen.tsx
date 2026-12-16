import { page } from "@projective/render";
import { type HomeTab, type HomeViewModel, HomeViewModelSchema } from "@projective/types/home";
import { define } from "@web/utils/state.ts";
import { isDevelopmentEnv } from "@web/utils/app-env.ts";
import { HomePage } from "../components/HomePage.tsx";
import { loadHomeData } from "../core/home-ssr.ts";

/**
 * The `/home` controller, shared by its three tabs (PRD-A1). The route is thin: the `(dashboard)`
 * guard has authenticated the session, {@link loadHomeData} resolves the whole view model as the
 * signed-in viewer, and the page receives it as one JSON-safe `home` prop. A 13–17 account asking for
 * `/home/analytics` is sent (303) to `/home`.
 *
 * Every tab also mounts the notice host (in {@link HomePage}): `/home` is where the dashboard guard
 * sends a refused surface, with a `?notice=` it turns into one toast and strips.
 */

// #region Handler
const TAB_TITLE: Readonly<Record<HomeTab, string>> = {
	overview: "Home · Projective",
	analytics: "Analytics · Home · Projective",
	activity: "Activity · Home · Projective",
};

/** The GET handler of one tab. */
export function homeHandlers(tab: HomeTab) {
	return define.handlers({
		async GET(ctx) {
			const result = await loadHomeData(ctx, tab);
			if ("redirect" in result) {
				return new Response(null, { status: 303, headers: { location: result.redirect } });
			}
			// A development build holds the loader to the SSOT shape, so a drift shows up in the log of
			// the first page that carries it rather than in the UI that reads it.
			if (isDevelopmentEnv()) {
				const parsed = HomeViewModelSchema.safeParse(result.home);
				if (!parsed.success) {
					console.warn(`[home] view model drift (${tab}):`, parsed.error.issues.slice(0, 5));
				}
			}
			ctx.state.title = TAB_TITLE[tab];
			return page({ home: result.home });
		},
	});
}
// #endregion

// #region Page
/** The page a tab renders, handed the resolved {@link HomeViewModel}. */
export function HomeScreen({ home }: { home: HomeViewModel }) {
	return <HomePage home={home} />;
}
// #endregion
