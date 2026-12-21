import type {
	ProjectFormat,
	ProjectStatus,
	ProjectSummary,
	ProjectViewerRole,
} from "@projective/types/projects";

/**
 * portfolio-model — the pure projections behind the `/projects` portfolio index.
 *
 * Everything the page prints that is DERIVED — the status filter and its counts, each project's stage
 * burn — is computed here from the same `ProjectSummary` rows the lane
 * renders, so the index and the lane beside it cannot disagree about a project. No JSX, no I/O.
 *
 * # What "stage burn" means here, and what it does not
 *
 * Burn is the share of a project's STAGES that are delivered: `completedStages / totalStages`. It is
 * the rate the engagement is working through its planned run. It is deliberately not a money figure —
 * the summary row carries no spend, and a "burn" computed from the budget label would be a number
 * nobody can stand behind (the catalogue's "never invent" rule). A project with no stage count (a
 * session, or a one-off whose row reports none) has no burn and is left out of the aggregate rather
 * than counted as 0%, which would drag the portfolio's figure down with work that has no stages to
 * burn through.
 */

// #region Status filter
/** The status filters the index offers, in reading order — `all` first, the lifecycle after. */
export const PORTFOLIO_FILTERS = ["all", "draft", "active", "on_hold", "completed"] as const;
export type PortfolioFilter = typeof PORTFOLIO_FILTERS[number];

/** The filter's visible label. */
export const PORTFOLIO_FILTER_LABEL: Record<PortfolioFilter, string> = {
	all: "All",
	draft: "Draft",
	active: "Active",
	on_hold: "On hold",
	completed: "Completed",
};

/**
 * The URL parameter the filter rides on. NOT `statuses`: that is the lane's own facet
 * (`projects-state.ts`), and sharing it would make filtering the index silently re-filter the lane.
 */
export const PORTFOLIO_PARAM = "status";

/** Parse the filter from the query string; anything unrecognised is `all`, never an error. */
export function parsePortfolioFilter(raw: string | null | undefined): PortfolioFilter {
	return (PORTFOLIO_FILTERS as readonly string[]).includes(raw ?? "")
		? raw as PortfolioFilter
		: "all";
}

/**
 * The index URL for a filter and an order — the bare `/projects` for the defaults, so each has one
 * address.
 */
export function portfolioHref(
	filter: PortfolioFilter,
	order: PortfolioOrder = DEFAULT_PORTFOLIO_ORDER,
): string {
	const params = new URLSearchParams();
	if (filter !== "all") params.set(PORTFOLIO_PARAM, filter);
	if (order !== DEFAULT_PORTFOLIO_ORDER) params.set(PORTFOLIO_ORDER_PARAM, order);
	const search = params.toString();
	return search ? `/projects?${search}` : "/projects";
}

/** The rows a filter keeps. `all` keeps every row, including a cancelled one. */
export function filterPortfolio(
	items: readonly ProjectSummary[],
	filter: PortfolioFilter,
): ProjectSummary[] {
	return filter === "all" ? [...items] : items.filter((it) => it.status === filter);
}

/** How many rows each filter would keep — the counts printed on the filter controls. */
export function countByFilter(items: readonly ProjectSummary[]): Record<PortfolioFilter, number> {
	const counts: Record<PortfolioFilter, number> = {
		all: items.length,
		draft: 0,
		active: 0,
		on_hold: 0,
		completed: 0,
	};
	for (const it of items) {
		if (it.status !== "cancelled" && it.status !== "archived") counts[it.status]++;
	}
	return counts;
}
// #endregion

// #region Order
/** The orders the index can be read in: latest activity first, by name, or along the lifecycle. */
export const PORTFOLIO_ORDERS = ["recent", "name", "status"] as const;
export type PortfolioOrder = typeof PORTFOLIO_ORDERS[number];

/** The order's visible label. */
export const PORTFOLIO_ORDER_LABEL: Record<PortfolioOrder, string> = {
	recent: "Recent",
	name: "Name",
	status: "Status",
};

/** The order the feed already answers in. */
export const DEFAULT_PORTFOLIO_ORDER: PortfolioOrder = "recent";

/** The URL parameter the order rides on. NOT `sort`, for {@link PORTFOLIO_PARAM}'s reason. */
export const PORTFOLIO_ORDER_PARAM = "order";

/** Parse the order from the query string; anything unrecognised is the default. */
export function parsePortfolioOrder(raw: string | null | undefined): PortfolioOrder {
	return (PORTFOLIO_ORDERS as readonly string[]).includes(raw ?? "")
		? raw as PortfolioOrder
		: DEFAULT_PORTFOLIO_ORDER;
}

/** Where each status stands when the list is read along the lifecycle: live work first. */
const LIFECYCLE: Record<ProjectStatus, number> = {
	active: 0,
	on_hold: 1,
	draft: 2,
	completed: 3,
	cancelled: 4,
	archived: 5,
};

/** The rows in an order. Ties keep the feed's own, latest activity first. */
export function orderPortfolio(
	items: readonly ProjectSummary[],
	order: PortfolioOrder,
): ProjectSummary[] {
	if (order === "name") return items.toSorted((a, b) => a.title.localeCompare(b.title));
	if (order === "status") {
		return items.toSorted((a, b) => LIFECYCLE[a.status] - LIFECYCLE[b.status]);
	}
	return [...items];
}
// #endregion

// #region Stage burn
/** Delivered stages against planned stages, with the ratio pre-computed (0–1). */
export interface StageBurn {
	completed: number;
	total: number;
	ratio: number;
}

/** One project's burn, or `null` when it has no stage count to burn through. */
export function stageBurnOf(item: ProjectSummary): StageBurn | null {
	const total = item.totalStages ?? 0;
	if (total <= 0) return null;
	const completed = Math.min(Math.max(item.completedStages ?? 0, 0), total);
	return { completed, total, ratio: completed / total };
}

/**
 * How many segments of a meter to fill. The meter is drawn as discrete segments (the §D.8.4 track
 * meter) so its geometry needs no inline style; above `max` segments it quantises, and the exact
 * figure is always printed beside it in words — a bar cannot be read aloud.
 */
export function meterSegments(burn: StageBurn, max = 20): { filled: number; total: number } {
	const total = Math.min(burn.total, max);
	const filled = burn.total <= max ? burn.completed : Math.round(burn.ratio * max);
	return { filled, total };
}
// #endregion

// #region Labels
/** A lifecycle status, in words. */
export const STATUS_LABEL: Record<ProjectStatus, string> = {
	draft: "Draft",
	active: "Active",
	on_hold: "On hold",
	completed: "Completed",
	cancelled: "Cancelled",
	archived: "Archived",
};

/**
 * A project's status in words, for its row and card. A personal project is never published, so its
 * standing draft reads "Personal" rather than as unfinished business (Decision #208).
 */
export function statusLabelFor(status: ProjectStatus, personal: boolean | undefined): string {
	return personal && status === "draft" ? "Personal" : STATUS_LABEL[status];
}

/** A work-flow format, in words. */
export const FORMAT_LABEL: Record<ProjectFormat, string> = {
	one_off: "One-off",
	pipeline: "Pipeline",
	session: "Session",
};

/** The viewer's role on a row, in words. */
export const ROLE_LABEL: Record<ProjectViewerRole, string> = {
	owner: "Owner",
	admin: "Admin",
	freelancer: "Freelancer",
	client: "Client",
	member: "Member",
};
// #endregion
