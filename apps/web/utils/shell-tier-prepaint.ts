import { LANE_BANDS, laneDensityOf, type LaneState } from "@ui/navigation/core/lane-width.ts";
import { PHONE_QUERY, TABLET_QUERY } from "@ui/navigation/core/shell-tier.ts";
import { SIDE_BY_SIDE_QUERY, STACKED_QUERY } from "@ui/core/viewport-segments.ts";
import { LocalKeys } from "@web/utils/storage-keys.ts";

/**
 * shell-tier-prepaint — what the shell of a tablet (DESIGN_SYSTEM.md §D.3) or of a screen a fold divides
 * in two (§D.16) needs settled before its first paint.
 *
 * The server cannot know the window's width or its fold, so it draws the rail and the lane as a desktop
 * has them. The column each stands in is right anyway, from the stylesheets; what they draw inside it is
 * keyed on attributes, and these scripts set those. Each island writes the same values when it revives.
 * They run once, inline, and change nothing outside what they name but the rail's remembered width.
 */

const TABLET = `matchMedia(${JSON.stringify(TABLET_QUERY)}).matches`;
const PHONE = `matchMedia(${JSON.stringify(PHONE_QUERY)}).matches`;
const FOLDED = `${
	JSON.stringify([SIDE_BY_SIDE_QUERY, STACKED_QUERY])
}.some((q)=>matchMedia(q).matches)`;

/** Whether this device keeps the rail wide, at a width that has room for it. */
const WIDE_RAIL = `localStorage.getItem(${
	JSON.stringify(LocalKeys.SIDEBAR_COLLAPSED)
})==="0"&&!${TABLET}`;

/**
 * `data-sidebar` on `:root`, for `<head>`: the rail at the width this device keeps it, the slim one by
 * default and always on a tablet. Beside a fold it has a pane to itself, unless the page's lane takes it,
 * which {@link LANE_PREPAINT_SCRIPT} settles where the lane is.
 */
export const SIDEBAR_PREPAINT_SCRIPT =
	`(()=>{try{document.documentElement.dataset.sidebar=${FOLDED}||${WIDE_RAIL}?"expanded":"collapsed";}catch(_){/* noop */}})();`;

/**
 * `data-guest-nav` on `:root`, for `<head>`: a signed-out page's side panel (`GuestAside`) at the width this
 * device keeps it, open by default, and always at its rail on a tablet, where it is a drawer.
 */
export const GUEST_NAV_PREPAINT_SCRIPT =
	`(()=>{try{document.documentElement.dataset.guestNav=${TABLET}||localStorage.getItem(${
		JSON.stringify(LocalKeys.GUEST_NAV_COLLAPSED)
	})==="1"?"collapsed":"expanded";}catch(_){/* noop */}})();`;

/** The lane drawn in `state`: its rail and its open form are the same DOM, keyed on these. */
const draw = (state: LaneState) =>
	`l.dataset.laneState="${state}";l.dataset.mode="${
		laneDensityOf(state)
	}";l.style.setProperty("--lane-band-min","${LANE_BANDS[state].min}px");`;

/**
 * The lane, for the end of its own markup: at its rail on a tablet, and open where a fold gives it a pane,
 * with the rail beside it back at its own width.
 */
export const LANE_PREPAINT_SCRIPT =
	`(()=>{try{const l=document.currentScript.parentElement.querySelector(".ui-splitter");if(${FOLDED}){if(${PHONE}||l.dataset.laneMode==="fixed-rail")return;${
		draw("open")
	}document.documentElement.dataset.sidebar=${WIDE_RAIL}?"expanded":"collapsed";}else if(${TABLET}){${
		draw("rail")
	}l.style.setProperty("--shell-lane-w","${LANE_BANDS.rail.min}px");}}catch(_){/* noop */}})();`;
