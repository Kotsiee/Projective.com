import type { UserContext } from "@projective/types/auth";
import { feedViewOf, type ProjectSummary } from "@projective/types/projects";
import type { ReadActor } from "@server/services/read-actor.ts";
import { PARTIAL_SEARCH_PARAM } from "@web/utils/client-nav.ts";
import { resolveProjectsFeed } from "./feed-ssr.ts";
import {
	parsePortfolioFilter,
	parsePortfolioOrder,
	PORTFOLIO_ORDER_PARAM,
	PORTFOLIO_PARAM,
	type PortfolioFilter,
	type PortfolioOrder,
} from "./portfolio-model.ts";

/**
 * portfolio-ssr — the SERVER-ONLY bootstrap for the `/projects` portfolio index.
 *
 * The rows come from the SAME read the lane beside the page paints from — `resolveProjectsFeed`, i.e.
 * `ProjectBackendService.list` — but with a query of the index's own: `scope=global` and nothing else.
 *
 *   - GLOBAL, because a portfolio is everything the reader is involved in. The lane defaults to the
 *     active workspace (the Implicit User Context rule), which is right for a navigator and wrong for
 *     an overview: a client whose briefs are posted under their business would open "Projects" and see
 *     their personal drafts only. Each row names its workspace instead.
 *   - NOTHING ELSE, because the lane's own search and facets (`?q=`, `?statuses=`, …) narrow the lane
 *     and must not quietly narrow the index beside it.
 *
 * The service caches the tenant's rows, so this is not a second database read.
 *
 * Never imported by an island (it reaches `@server/services` through `feed-ssr`).
 */

/** Everything the portfolio page renders, resolved for the first byte. */
export interface PortfolioBootstrap {
	/** Every project in every workspace the reader belongs to, newest activity first. */
	items: ProjectSummary[];
	/** The status filter the URL asked for. */
	filter: PortfolioFilter;
	/** The order the URL asked for. */
	order: PortfolioOrder;
	/** Whether the reader can sell services, so the empty-area menu may offer New service. */
	canOfferServices: boolean;
	/** Which workspaces the list spans — the one workspace's name, or "N workspaces". */
	contextLabel: string;
	/**
	 * The feed read's refusal (a lapsed session, an unreachable database), or `null`. Set, the page
	 * says the projects could not be loaded instead of "No projects yet" (PRD-B1).
	 */
	loadError: string | null;
	/** This page's own address, for the failure's reload link. */
	retryHref: string;
}

/** Resolve the portfolio for a request. */
export async function resolvePortfolio(
	url: URL,
	context: UserContext,
	actor: ReadActor,
): Promise<PortfolioBootstrap> {
	const feed = await resolveProjectsFeed(
		new URL("/projects?scope=global", url),
		context,
		actor,
	);
	// The portfolio is the work the viewer commissioned, a service they bought included (#427).
	const items = feed.payload.items.filter((it) => feedViewOf(it) === "projects");
	const workspaces = new Set(items.map((it) => it.scopeId));
	const shown = new URL(url);
	shown.searchParams.delete(PARTIAL_SEARCH_PARAM);
	return {
		items,
		filter: parsePortfolioFilter(url.searchParams.get(PORTFOLIO_PARAM)),
		order: parsePortfolioOrder(url.searchParams.get(PORTFOLIO_ORDER_PARAM)),
		canOfferServices: feed.canOfferServices,
		contextLabel: workspaces.size === 1 ? items[0].scopeLabel : `${workspaces.size} workspaces`,
		loadError: feed.loadError,
		retryHref: `${shown.pathname}${shown.search}`,
	};
}
