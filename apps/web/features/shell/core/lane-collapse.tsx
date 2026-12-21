import type { MiddleLaneCollapse } from "@projective/ui/navigation";
import { MIDDLE_LANE_TOGGLE_EVENT } from "@web/utils/lane-events.ts";
import { SidebarToggleIcon } from "./nav-icons.tsx";

/**
 * laneCollapse — the `collapse` of every app lane's `MiddleLane`: the rail's morphing toggle glyph, and
 * the window event the shell's `MiddleNavSplitter` answers by shutting the lane, or reopening it at the
 * width it last had. No `detail`, because only the splitter knows which way that is.
 */
export function laneCollapse(): MiddleLaneCollapse {
	return {
		icon: <SidebarToggleIcon />,
		onToggle: () => globalThis.dispatchEvent(new CustomEvent(MIDDLE_LANE_TOGGLE_EVENT)),
	};
}
