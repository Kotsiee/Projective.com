import type { MenuItem } from "@ui/types/mod.ts";
import { canvasActions, canvasMenu } from "@ui/navigation/core/canvas-actions.ts";
import type {
	ProjectFeedParams,
	ProjectSort,
	ProjectSortDir,
	ProjectStatus,
} from "@projective/types/projects";
import { projectCreateRows } from "./portfolio-menu.ts";

/**
 * project-lane-menu — the menu of the `/projects` lane's empty space, and the sort and status words it
 * shares with the lane's Filter popover, so the two controls over one feed cannot disagree.
 */

/** The feed's orders, in menu order. */
export const PROJECT_LANE_SORTS: readonly { value: ProjectSort; label: string }[] = [
	{ value: "recent", label: "Recent" },
	{ value: "priority", label: "Priority" },
	{ value: "alphabetical", label: "A–Z" },
];

/** The statuses the feed filters on. An archived project never reaches it (Decision #80). */
export const PROJECT_LANE_STATUSES: readonly { value: ProjectStatus; label: string }[] = [
	{ value: "active", label: "Active" },
	{ value: "draft", label: "Draft" },
	{ value: "completed", label: "Complete" },
	{ value: "cancelled", label: "Cancelled" },
];

/** What the lane's empty-area menu reads and runs. */
export interface ProjectLaneMenuInput {
	params: ProjectFeedParams;
	/** Whether the reader sells services: New service opens the listing form in Catalogue. */
	canOfferServices: boolean;
	/** The lane's own create. */
	create: () => void;
	onSort: (sort: ProjectSort) => void;
	onDirection: (dir: ProjectSortDir) => void;
	onStatuses: (statuses: ProjectStatus[]) => void;
	/** The middle lane's own row. */
	lane: MenuItem[];
}

/** New project · New service | Sort by · Filter | the lane's toggle. */
export function projectLaneMenu(input: ProjectLaneMenuInput): MenuItem[] {
	const { params, onStatuses } = input;
	const { statuses } = params;
	return canvasMenu({
		create: projectCreateRows({ command: input.create }, input.canOfferServices),
		sort: canvasActions.sortBy({
			options: PROJECT_LANE_SORTS,
			value: params.sort,
			onSort: input.onSort,
			direction: params.dir,
			onDirection: input.onDirection,
		}),
		filter: canvasActions.filter({
			options: PROJECT_LANE_STATUSES,
			active: statuses,
			onToggle: (value) =>
				onStatuses(
					statuses.includes(value) ? statuses.filter((s) => s !== value) : [...statuses, value],
				),
			onReset: () => onStatuses([]),
		}),
		view: input.lane,
	});
}
