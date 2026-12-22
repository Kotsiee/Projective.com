import type { ComponentChildren, JSX } from "preact";
import { EmptyState } from "@projective/ui/utils";
import { Icon } from "@projective/ui/icons";
import type { ProjectSummary } from "@projective/types/projects";
import PortfolioList from "../../islands/PortfolioList.island.tsx";
import PortfolioStyleAnchor from "../../islands/PortfolioStyleAnchor.island.tsx";
import {
	countByFilter,
	filterPortfolio,
	orderPortfolio,
	PORTFOLIO_FILTER_LABEL,
	PORTFOLIO_FILTERS,
	type PortfolioFilter,
	portfolioHref,
	type PortfolioOrder,
} from "../../core/portfolio-model.ts";

/**
 * ProjectPortfolio — the `/projects` index: every project in the active workspace, each with its own
 * stage burn, and a status filter. There is no portfolio-wide burn bar (removed by Decision #776): a
 * sum of stages across unrelated engagements answers no question a reader acts on, and it pushed the
 * list below the fold.
 *
 * A SERVER component. The status filter and the order re-address the page (`?status=`, `?order=`), so
 * the list they drive is re-rendered by the server, and a filtered view a reader cannot link to is a
 * view they cannot come back to. The rows are an island, {@link PortfolioList}, only because each has a
 * menu; it draws them exactly as they are handed over.
 *
 * Layout follows the anti-card rules: the summary is unboxed type on the page's ground, the list is
 * hairline-separated rows (no card per project, no container around the list), metadata is one
 * middot line, and the only contained things are the filter controls (controls), their figures
 * (counts) and each row's lifecycle status (§B.11 — the three things containment is for).
 *
 * The empty state's one action opens the Quick-Init create modal over this page: `?create=1` is a
 * create address, which the shell's create host answers (the header's Create menu uses the same one).
 */
export interface ProjectPortfolioProps {
	items: readonly ProjectSummary[];
	filter: PortfolioFilter;
	order: PortfolioOrder;
	/** Whether the reader sells services (the empty-area menu's New service). */
	canOfferServices: boolean;
	contextLabel: string;
	/**
	 * Sections that follow the list on the same ground — the viewer's sent proposals
	 * (`ProposalList`). Rendered in the empty state too: a freelancer with no projects of their own
	 * may still have proposals out.
	 */
	children?: ComponentChildren;
	/**
	 * Why the projects could not be read, or absent. With no rows to show, the page says this and
	 * offers a reload, never "No projects yet" — that would tell a reader whose database is down that
	 * they have no projects (PRD-B1).
	 */
	loadError?: string | null;
	/** The page's own address, reloaded by the failure's Try again. */
	retryHref?: string;
}

export function ProjectPortfolio(
	{ items, filter, order, canOfferServices, contextLabel, children, loadError, retryHref }:
		ProjectPortfolioProps,
): JSX.Element {
	if (items.length === 0 && loadError) {
		return (
			<div class="prj-port prj-port--empty">
				<PortfolioStyleAnchor />
				<EmptyState
					size="lg"
					icon={<Icon name="refresh" size="xl" />}
					title="Your projects couldn't be loaded"
					description={loadError}
					actions={
						<a
							class="ui-button ui-button--neutral ui-button--outlined ui-button--size-md"
							href={retryHref ?? "/projects"}
						>
							<span class="ui-button__label">Try again</span>
						</a>
					}
				/>
				{children}
			</div>
		);
	}
	if (items.length === 0) {
		return (
			<div class="prj-port prj-port--empty">
				<PortfolioStyleAnchor />
				{
					/* The empty state every surface draws (Decision #775): the large register, its glyph, one
					   teal create on the size ramp's radius. */
				}
				<EmptyState
					size="lg"
					icon={<Icon name="projects" size="xl" />}
					title="No projects yet"
					description="Post a brief, split it into stages and staff each one. You can set everything else up after the draft exists."
					actions={
						<a
							class="ui-button ui-button--primary ui-button--filled ui-button--size-md"
							href="/projects?create=1"
						>
							<span class="ui-button__icon">
								<Icon name="plus" size="sm" />
							</span>
							<span class="ui-button__label">Create a project</span>
						</a>
					}
				/>
				<PortfolioList
					items={[]}
					filter={filter}
					order={order}
					canOfferServices={canOfferServices}
				/>
				{children}
			</div>
		);
	}

	const counts = countByFilter(items);
	const visible = orderPortfolio(filterPortfolio(items, filter), order);

	return (
		<div class="prj-port">
			<PortfolioStyleAnchor />

			<header class="prj-port__head">
				<h1 class="prj-port__title">Projects</h1>
				<p class="prj-port__meta">
					{contextLabel}
					<span aria-hidden="true">·</span>
					<span>
						<span class="prj-port__num">{items.length}</span>{" "}
						{items.length === 1 ? "project" : "projects"}
					</span>
				</p>
			</header>

			<nav class="prj-port__filters" aria-label="Filter projects by status">
				{PORTFOLIO_FILTERS.map((f) => (
					<a
						key={f}
						class="prj-port__filter"
						href={portfolioHref(f, order)}
						aria-current={f === filter ? "page" : undefined}
					>
						<span>{PORTFOLIO_FILTER_LABEL[f]}</span>
						<span class="prj-port__count">{counts[f]}</span>
					</a>
				))}
			</nav>

			{visible.length === 0 && (
				<p class="prj-port__none">
					No {PORTFOLIO_FILTER_LABEL[filter].toLowerCase()} projects.{" "}
					<a class="prj-port__inline" href={portfolioHref("all", order)}>Show all</a>
				</p>
			)}
			<PortfolioList
				items={visible}
				filter={filter}
				order={order}
				canOfferServices={canOfferServices}
			/>

			{children}
		</div>
	);
}
