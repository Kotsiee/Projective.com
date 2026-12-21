import type { JSX } from "preact";
import {
	type ContextSurfaceSource,
	isBackground,
	resolveSurface,
} from "../core/context-surface.ts";
import { ActionMenu, type ActionMenuProps } from "./ActionMenu.tsx";

/** The shell's own regions: the page's `<main>`, and the middle-nav lane beside it. */
export type CanvasRegion = "canvas" | "lane";

/** Props for {@link CanvasContextMenu}. */
export interface CanvasContextMenuProps {
	/** Rows, usually from `canvasMenu`. An empty list leaves every right-click to the browser. */
	model: ActionMenuProps["model"];
	/**
	 * The area whose empty space opens the menu: a shell region by name, or an element of the page's own
	 * (a ref or a getter) for a lane shown in a drawer or a board inside a page.
	 */
	surface: CanvasRegion | ContextSurfaceSource;
	/** Accessible name of the menu, for example "Projects list actions". */
	"aria-label": string;
}

const REGION: Record<CanvasRegion, string> = {
	canvas: ".ui-page-canvas__body",
	lane: ".ui-middle-nav__lane",
};

/**
 * CanvasContextMenu — what a right-click on a page's empty space offers: create, sort, filter and view.
 * It is an {@link ActionMenu} with no kebab, bound to a region rather than an item, so it draws and
 * behaves the same.
 *
 * It opens on background only. Links, buttons, fields, media, selectable text under the pointer and
 * anything inside an item that has an `ActionMenu` `surface` of its own are left alone, and so are the
 * cases every menu leaves to the browser: a live selection and Shift+right-click.
 *
 * It wraps nothing. A wrapper would miss the region's own padding, where most empty space is, and would
 * break the flex column a lane and a canvas lay out. Render it once in the page's own island.
 *
 * Every row must also be reachable from a visible control. A right-click is a shortcut that touch and
 * most keyboard readers never find.
 *
 * @example
 * ```tsx
 * <CanvasContextMenu
 *   surface="canvas"
 *   aria-label="Listings actions"
 *   model={canvasMenu({
 *     create: [{ label: "New listing", icon: "plus", command: () => openCreate() }],
 *     sort: canvasActions.sortBy({ options: SORTS, value: sort.value, onSort }),
 *     filter: canvasActions.filter({ options: STATUSES, active: statuses.value, onToggle, onReset }),
 *     view: [canvasActions.toggleLane({ collapsed: closed.value, onToggle: toggleLane })],
 *   })}
 * />
 * ```
 */
export function CanvasContextMenu(props: CanvasContextMenuProps): JSX.Element {
	const { surface } = props;
	const region = (): HTMLElement | null =>
		typeof surface === "string"
			? document.querySelector<HTMLElement>(REGION[surface])
			: resolveSurface(surface);
	return (
		<ActionMenu
			model={props.model}
			aria-label={props["aria-label"]}
			surface={region}
			surfaceExclude={(target, at) => {
				const area = region();
				return !area || !isBackground(area, target, at);
			}}
		/>
	);
}
