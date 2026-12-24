/**
 * The middle-nav lane's four width states, as pure numbers (DESIGN_SYSTEM.md §D.2, Decision #782).
 *
 * A lane is only ever drawn at a width inside one of {@link LANE_BANDS}. The splitter snaps the
 * pointer, the arrow keys and a restored width through this module, and the app's cookie codec and
 * pre-paint script read the same bands, so the server, the first paint and the drag cannot disagree
 * about where the lane ends. No DOM and no stylesheet: unit-tested.
 */

// #region Bands
/**
 * - `rail` — closed: the 56px icon column.
 * - `compact` — one-line rows, short or icon tabs, the search folded to an icon.
 * - `open` — the default: text tabs, inline search, the full footer.
 * - `expanded` — `open` with room for two-line previews and inline metadata.
 */
export type LaneState = "rail" | "compact" | "open" | "expanded";

/** Whether a lane can change width at all: `fixed-rail` stands at `rail` with no handle or toggle. */
export type LaneMode = "resizable" | "fixed-rail";

/** Each state's inclusive pixel band, narrowest first. */
export const LANE_BANDS = {
	rail: { min: 56, max: 56 },
	compact: { min: 180, max: 239 },
	open: { min: 260, max: 300 },
	expanded: { min: 320, max: 420 },
} as const satisfies Record<LaneState, { min: number; max: number }>;

/** The states in width order. */
export const LANE_STATES = ["rail", "compact", "open", "expanded"] as const;

/** The narrowest and widest a lane can be. */
export const LANE_WIDTH_RANGE = {
	min: LANE_BANDS.rail.min,
	max: LANE_BANDS.expanded.max,
} as const;

/** The lane width when nothing says otherwise — the `--shell-lane-w` token default. */
export const LANE_DEFAULT_WIDTH = 280;

/**
 * How wide the lane opens over a tablet's page: the width the reader keeps it at on a desktop, or the
 * default when that is its rail or its compact form, neither of which is worth opening a drawer for.
 */
export function laneDrawerWidth(width: number): number {
	return width >= LANE_BANDS.open.min ? width : LANE_DEFAULT_WIDTH;
}
// #endregion

// #region Snapping
/**
 * The nearest width a lane may take: `raw` itself inside a band, otherwise the closest band edge, a
 * tie going to the wider one. Past the last band this is the hard cap.
 */
export function snapLaneWidth(raw: number): number {
	const width = Math.round(raw);
	let nearest: number = LANE_BANDS.rail.min;
	let distance = Infinity;
	for (const state of LANE_STATES) {
		const { min, max } = LANE_BANDS[state];
		const candidate = Math.min(Math.max(width, min), max);
		const away = Math.abs(width - candidate);
		if (away <= distance) {
			distance = away;
			nearest = candidate;
		}
	}
	return nearest;
}

/** The state a width belongs to — of any number, the state it snaps into. */
export function laneStateOf(raw: number): LaneState {
	const width = snapLaneWidth(raw);
	return LANE_STATES.find((state) => width <= LANE_BANDS[state].max) ?? "expanded";
}

/**
 * One keyboard step from a snapped `width`. A step too short to leave its band across a gap (56 + 16
 * snaps straight back to 56) goes to the neighbouring band's near edge instead, so an arrow key always
 * moves the lane until it reaches an end.
 */
export function stepLaneWidth(width: number, delta: number): number {
	const next = snapLaneWidth(width + delta);
	if (delta > 0 ? next > width : next < width) return next;
	const at = LANE_STATES.indexOf(laneStateOf(width));
	const neighbour = LANE_STATES[at + Math.sign(delta)];
	if (!neighbour) return width;
	return delta > 0 ? LANE_BANDS[neighbour].min : LANE_BANDS[neighbour].max;
}
// #endregion

// #region Density
/** The density names a lane that has not moved to `MiddleLane` still keys its stylesheet on. */
export type LaneDensity = "collapsed" | "compact" | "full";

/** The `data-mode` value for a state: `rail` is `collapsed`, `open` and `expanded` are both `full`. */
export function laneDensityOf(state: LaneState): LaneDensity {
	if (state === "rail") return "collapsed";
	return state === "compact" ? "compact" : "full";
}
// #endregion
