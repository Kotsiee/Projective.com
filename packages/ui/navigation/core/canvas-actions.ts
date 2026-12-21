import type { MenuItem } from "../../types/mod.ts";
import type { SortDirection } from "../../fields/islands/SortControl.tsx";
import { composeMenu } from "./link-actions.ts";

// #region Types
/** One option of a sort, filter or layout submenu. */
export interface MenuChoice<T extends string = string> {
	value: T;
	label: string;
	icon?: string;
}

/** Input to {@link canvasActions.choice}: a submenu with one option ticked. */
export interface MenuChoiceInput<T extends string = string> {
	label: string;
	icon?: string;
	options: readonly MenuChoice<T>[];
	value: T;
	onSelect: (value: T) => void;
}

/** Input to {@link canvasActions.sortBy}. A lane's `LaneFilterSortSpec` fits as it is. */
export interface MenuSortInput<T extends string = string> {
	options: readonly MenuChoice<T>[];
	value: T;
	onSort: (value: T) => void;
	/** Omitted with {@link MenuSortInput.onDirection}: no direction rows. */
	direction?: SortDirection;
	onDirection?: (direction: SortDirection) => void;
}

/** Input to {@link canvasActions.filter}. */
export interface MenuFilterInput<T extends string = string> {
	/** The submenu's name (default `"Filter"`); name the facet when a surface has several. */
	label?: string;
	options: readonly MenuChoice<T>[];
	/** The values that narrow the list now. */
	active: readonly T[];
	onToggle: (value: T) => void;
	/** Clears the facet; offered only while something is ticked. */
	onReset?: () => void;
}

/** The groups of an empty-area menu, in the order it draws them. */
export interface CanvasMenuGroups {
	/** What can be made here: New project, New folder, Upload. */
	create?: readonly MenuItem[];
	sort?: MenuItem;
	/** One row per facet. */
	filter?: MenuItem | readonly MenuItem[];
	/** Layout, lane and refresh rows. */
	view?: readonly MenuItem[];
}
// #endregion

function choiceRows<T extends string>(
	options: readonly MenuChoice<T>[],
	value: T | undefined,
	onSelect: (value: T) => void,
): MenuItem[] {
	return options.map((option) => ({
		key: option.value,
		label: option.label,
		icon: option.icon,
		choice: "radio",
		checked: option.value === value,
		command: () => onSelect(option.value),
	}));
}

function choice<T extends string>(input: MenuChoiceInput<T>): MenuItem {
	return {
		key: `choice:${input.label}`,
		label: input.label,
		icon: input.icon,
		items: choiceRows(input.options, input.value, input.onSelect),
	};
}

const DIRECTIONS: readonly MenuChoice<SortDirection>[] = [
	{ value: "asc", label: "Ascending" },
	{ value: "desc", label: "Descending" },
];

/**
 * The standard rows of an empty-area menu. Each reads the surface's own state, so what is ticked is
 * what the page shows; hand the result to {@link canvasMenu}.
 */
export const canvasActions = {
	/** A submenu with one option ticked: a one-of-many filter, a calendar's Day · Week · Month. */
	choice,
	/** Sort by ▸ the options, then Ascending · Descending when the surface has a direction. */
	sortBy: <T extends string>(input: MenuSortInput<T>): MenuItem => ({
		key: "sort",
		label: "Sort by",
		icon: "sort",
		items: composeMenu(
			choiceRows(input.options, input.value, input.onSort),
			input.onDirection ? choiceRows(DIRECTIONS, input.direction, input.onDirection) : [],
		),
	}),
	/** Filter ▸ tick boxes that leave the menu open, then Clear filters while any is ticked. */
	filter: <T extends string>(input: MenuFilterInput<T>): MenuItem => {
		const label = input.label ?? "Filter";
		const rows = input.options.map((option): MenuItem => ({
			key: option.value,
			label: option.label,
			icon: option.icon,
			choice: "checkbox",
			checked: input.active.includes(option.value),
			keepOpen: true,
			command: () => input.onToggle(option.value),
		}));
		const reset: MenuItem[] = input.onReset && input.active.length > 0
			? [{
				key: "filter-reset",
				label: "Clear filters",
				icon: "filter-off",
				command: input.onReset,
			}]
			: [];
		return { key: `filter:${label}`, label, icon: "filter", items: composeMenu(rows, reset) };
	},
	/** View ▸ how the surface lays its items out: Grid · List. */
	layout: <T extends string>(
		input: Omit<MenuChoiceInput<T>, "label" | "icon"> & { label?: string },
	): MenuItem => choice({ ...input, label: input.label ?? "View", icon: "grid" }),
	/** Collapse or expand the middle lane, in its own toggle's words. */
	toggleLane: (input: { collapsed: boolean; onToggle: () => void }): MenuItem => ({
		key: "toggle-lane",
		label: input.collapsed ? "Expand lane" : "Collapse lane",
		icon: input.collapsed ? "chevrons-right" : "chevrons-left",
		command: input.onToggle,
	}),
	/** Read the surface's data again. */
	refresh: (input: { onSelect: () => void }): MenuItem => ({
		key: "refresh",
		label: "Refresh",
		icon: "refresh",
		command: input.onSelect,
	}),
};

/**
 * The rows of an empty-area menu: create, then sort and filter, then view, with a divider between the
 * groups that have rows. An empty result opens no menu, and the browser keeps the right-click.
 */
export function canvasMenu(groups: CanvasMenuGroups): MenuItem[] {
	const filters = groups.filter === undefined
		? []
		: Array.isArray(groups.filter)
		? groups.filter
		: [groups.filter];
	return composeMenu(
		groups.create ?? [],
		[...(groups.sort ? [groups.sort] : []), ...filters],
		groups.view ?? [],
	);
}
