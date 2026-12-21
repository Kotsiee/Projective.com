import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import "../styles/portfolio.css";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { ActionMenu, CanvasContextMenu } from "@projective/ui/navigation";
import { laneToggleRows } from "@web/utils/canvas-menu-rows.ts";
import type { ProjectSummary } from "../types/projects-types.ts";
import { projectMenu, type ProjectMenuActions, projectMenuHref } from "../core/project-menu.ts";
import { portfolioMenu } from "../core/portfolio-menu.ts";
import { withNoticeParam } from "../core/project-notice.ts";
import {
	FORMAT_LABEL,
	meterSegments,
	PORTFOLIO_FILTER_LABEL,
	type PortfolioFilter,
	type PortfolioOrder,
	ROLE_LABEL,
	type StageBurn,
	stageBurnOf,
	statusLabelFor,
} from "../core/portfolio-model.ts";
import { type ProjectChange, useProjectActions } from "../hooks/useProjectActions.tsx";

/**
 * PortfolioList — the rows of the `/projects` index and the menus on them. Each row's kebab and a
 * right-click anywhere on the row open {@link projectMenu}, the lane card's own menu; a right-click on
 * the page's empty space opens {@link portfolioMenu}.
 *
 * The rows arrive from the server already filtered and ordered, and this draws them as they came: a
 * filter or an order is an address, and a write that lands reloads the page, so the list, its counts
 * and the lane beside it all re-read the same rows. The outcome is said on arrival, through the
 * page's `?notice=` flash.
 */
export interface PortfolioListProps {
	/** The rows to draw, filtered and ordered by the server. Empty draws the empty-area menu alone. */
	items: readonly ProjectSummary[];
	filter: PortfolioFilter;
	order: PortfolioOrder;
	canOfferServices: boolean;
}

const NOTICE = {
	archived: "project-archived",
	cancelled: "project-cancelled",
	deleted: "project-deleted",
} as const satisfies Record<ProjectChange, string>;

function reloadSaying(change: ProjectChange): void {
	const { pathname, search } = globalThis.location;
	globalThis.location.assign(withNoticeParam(`${pathname}${search}`, NOTICE[change]));
}

export default function PortfolioList(props: PortfolioListProps): JSX.Element {
	const { items, filter, order, canOfferServices } = props;
	const actions = useProjectActions({ onChanged: (_project, change) => reloadSaying(change) });

	return (
		<>
			{items.length > 0 && (
				<ul class="prj-port__list" aria-label={`${PORTFOLIO_FILTER_LABEL[filter]} projects`}>
					{items.map((item) => (
						<PortfolioRow key={item.id} item={item} act={actions.actionsFor(item)} />
					))}
				</ul>
			)}
			<CanvasContextMenu
				surface="canvas"
				aria-label="Projects actions"
				model={() =>
					portfolioMenu({
						filter,
						order,
						canOfferServices,
						go: (href) => globalThis.location.assign(href),
						lane: laneToggleRows(),
					})}
			/>
			{actions.dialogs}
		</>
	);
}

// #region Row
/** One project: the title as the row's link, a meta line, its lifecycle status, its stage burn, its menu. */
function PortfolioRow(
	{ item, act }: { item: ProjectSummary; act: ProjectMenuActions },
): JSX.Element {
	const rowRef = useRef<HTMLLIElement>(null);
	const burn = stageBurnOf(item);
	const meta = [FORMAT_LABEL[item.format], ROLE_LABEL[item.viewerRole], item.scopeLabel];
	if (item.counterparty) meta.push(item.counterparty.name);
	if (item.budgetLabel) meta.push(item.budgetLabel);

	return (
		<li ref={rowRef} class="prj-port__row" data-status={item.status}>
			<a class="prj-port__link" href={projectMenuHref(item.slug)}>
				<span class="prj-port__name">{item.title}</span>
				<span class="prj-port__rowmeta">{meta.join(" · ")}</span>
			</a>

			<span class="prj-port__status" data-status={item.status}>
				<span class="prj-port__dot" aria-hidden="true" />
				{statusLabelFor(item.status, item.personal)}
			</span>

			<span class="prj-port__burn">
				{burn
					? (
						<>
							<SegmentMeter burn={burn} />
							<span class="prj-port__burnnote">
								<span class="prj-port__num">{burn.completed}</span>/<span class="prj-port__num">
									{burn.total}
								</span>{" "}
								stages
							</span>
						</>
					)
					: (
						<span class="prj-port__burnnote prj-port__burnnote--none">
							<Icon name="projects" size="xs" aria-hidden />
							No stages
						</span>
					)}
			</span>

			<span class="prj-port__more">
				<ActionMenu
					model={projectMenu(item, act)}
					surface={rowRef}
					aria-label={`Actions for ${item.title}`}
					trigger={(api) => (
						<Button
							triggerRef={api.ref}
							variant="text"
							severity="secondary"
							size="sm"
							iconOnly
							rounded
							icon={<Icon name="kebab" size="sm" />}
							aria-label={`Actions for ${item.title}`}
							aria-haspopup="menu"
							aria-expanded={api.expanded}
							aria-controls={api.panelId}
							onClick={api.toggle}
						/>
					)}
				/>
			</span>
		</li>
	);
}
// #endregion

// #region Meter
/**
 * A segmented track meter (§D.8.4): one segment per stage, filled for delivered ones. Discrete
 * segments rather than a width-driven fill, so the geometry is pure markup and needs no inline style
 * and no animated property — and decorative (`aria-hidden`), because the figure beside it is the fact.
 */
function SegmentMeter({ burn }: { burn: StageBurn }): JSX.Element {
	const { filled, total } = meterSegments(burn, 12);
	return (
		<span class="prj-port__meter" aria-hidden="true">
			{Array.from(
				{ length: total },
				(_, i) => (
					<span
						key={i}
						class="prj-port__seg"
						data-done={i < filled ? "true" : undefined}
					/>
				),
			)}
		</span>
	);
}
// #endregion
