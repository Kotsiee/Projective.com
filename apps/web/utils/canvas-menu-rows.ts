import type { MenuItem } from "@ui/types/mod.ts";
import { canvasActions } from "@ui/navigation/core/canvas-actions.ts";
import { MIDDLE_LANE_TOGGLE_EVENT, type MiddleLaneToggleDetail } from "./lane-events.ts";

/**
 * canvas-menu-rows — the row every page's empty-area menu shares: the middle lane's own toggle. The
 * package's `canvasActions` draws it; the splitter that answers it belongs to the shell, so the wiring
 * between the two lives here.
 */

/** The middle lane's frame, when the page has one on screen. */
function laneOnScreen(): HTMLElement | null {
	if (typeof document === "undefined") return null;
	const lane = document.querySelector<HTMLElement>(".ui-splitter[data-mode]");
	return lane && lane.getClientRects().length > 0 ? lane : null;
}

/**
 * Shut the middle lane to its rail, or reopen it. No row on a page with no lane, or where the lane is
 * off screen (below `--bp-md`). Read when the menu opens rather than when the page renders, so the
 * words follow the lane.
 */
export function laneToggleRows(): MenuItem[] {
	const lane = laneOnScreen();
	if (!lane) return [];
	const collapsed = lane.dataset.mode === "collapsed";
	return [canvasActions.toggleLane({
		collapsed,
		onToggle: () => {
			const detail: MiddleLaneToggleDetail = { collapsed: !collapsed };
			globalThis.dispatchEvent(new CustomEvent(MIDDLE_LANE_TOGGLE_EVENT, { detail }));
		},
	})];
}
