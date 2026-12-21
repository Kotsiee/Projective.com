import type { MenuItem } from "@ui/types/mod.ts";
import { canvasActions, canvasMenu } from "@ui/navigation/core/canvas-actions.ts";
import {
	PORTFOLIO_FILTER_LABEL,
	PORTFOLIO_FILTERS,
	PORTFOLIO_ORDER_LABEL,
	PORTFOLIO_ORDERS,
	type PortfolioFilter,
	portfolioHref,
	type PortfolioOrder,
} from "./portfolio-model.ts";

/** What the index's empty-area menu reads and runs. */
export interface PortfolioMenuInput {
	filter: PortfolioFilter;
	order: PortfolioOrder;
	/** Whether the reader sells services: New service opens the listing form in Catalogue. */
	canOfferServices: boolean;
	/** Open the index at another filter or order. Both are server-rendered, so each is an address. */
	go: (href: string) => void;
	/** The middle lane's own row, when the page has a lane. */
	lane: MenuItem[];
}

/** New project, and New service for a reader who sells: what either empty-area menu can make. */
export function projectCreateRows(
	project: Pick<MenuItem, "url" | "command">,
	canOfferServices: boolean,
): MenuItem[] {
	const rows: MenuItem[] = [{ key: "new-project", label: "New project", icon: "plus", ...project }];
	if (canOfferServices) {
		rows.push({
			key: "new-service",
			label: "New service",
			icon: "service",
			url: "/catalogue?create=service",
		});
	}
	return rows;
}

/**
 * The rows a right-click on the `/projects` index's empty space opens. Archived is no filter here: the
 * feed never answers an archived project (Decision #80), so the choice could only ever show nothing.
 */
export function portfolioMenu(input: PortfolioMenuInput): MenuItem[] {
	const { filter, order, go } = input;
	return canvasMenu({
		create: projectCreateRows({ url: "/projects?create=1" }, input.canOfferServices),
		sort: canvasActions.sortBy({
			options: PORTFOLIO_ORDERS.map((value) => ({ value, label: PORTFOLIO_ORDER_LABEL[value] })),
			value: order,
			onSort: (next) => go(portfolioHref(filter, next)),
		}),
		filter: canvasActions.choice({
			label: "Filter",
			icon: "filter",
			options: PORTFOLIO_FILTERS.map((value) => ({ value, label: PORTFOLIO_FILTER_LABEL[value] })),
			value: filter,
			onSelect: (next) => go(portfolioHref(next, order)),
		}),
		view: input.lane,
	});
}
