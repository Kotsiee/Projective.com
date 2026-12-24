import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { useSignal, useSignalEffect } from "@preact/signals";
import "../styles/splitter.css";
import { styleVars } from "../../core/style.ts";
import { Backdrop } from "../../overlay/islands/Backdrop.tsx";
import { useLaneDrawer } from "../hooks/useLaneDrawer.ts";
import { useSplitter, type UseSplitterOptions } from "../hooks/useSplitter.ts";
import { useFoldPane } from "../hooks/useFoldPane.ts";
import { useTabletShell } from "../hooks/useTabletShell.ts";
import {
	LANE_BANDS,
	LANE_WIDTH_RANGE,
	laneDensityOf,
	laneDrawerWidth,
	type LaneMode,
	type LaneState,
	laneStateOf,
	snapLaneWidth,
	stepLaneWidth,
} from "../core/lane-width.ts";

/** The splitter options a lane takes: its bounds, stops and edge belong to the four width states. */
type LaneSplitterOptions = Pick<
	UseSplitterOptions,
	"initial" | "storageKey" | "collapseEventName" | "step" | "onCommit"
>;

export interface MiddleNavSplitterProps extends LaneSplitterOptions {
	/**
	 * `resizable` (default) drags, steps and toggles through the four width states. `fixed-rail` is a
	 * page whose lane is only ever the 56px icon rail: no handle, no toggle, and the reader's stored
	 * width is neither read nor written.
	 */
	mode?: LaneMode;
	/** The lane content (comms lists, filters, channels). */
	children?: ComponentChildren;
	/**
	 * Opt-in: mirror the live lane width onto an ANCESTOR element as a CSS custom property, so layout
	 * OUTSIDE the splitter subtree can track it live. The width var is set inline on `.ui-splitter`
	 * (this element) and therefore only inherits DOWN — a sibling/ancestor frame (e.g. the shell's
	 * nested-frame seam, which sits inline-start-adjacent to the lane) cannot otherwise read the dragged
	 * value. Publishing it to the closest {@link publishWidthSelector} ancestor closes that gap. Off by
	 * default — the package stays portable and DOM-side-effect-free unless a consumer asks for it.
	 */
	publishWidthVar?: string;
	/** Ancestor selector to publish {@link publishWidthVar} onto (default the closest `.ui-app-shell`). */
	publishWidthSelector?: string;
	/**
	 * The host could not tell the server the persisted width (no mirror cookie yet), so the SERVER
	 * render omits the inline `--shell-lane-w` and the lane inherits the value a pre-paint script
	 * wrote on `:root` from `localStorage`. Without it the inline `initial` would beat that inherited
	 * value and the lane would paint at the default, then snap when the island revives. The client
	 * render always writes the inline value, so drag and collapse are unaffected.
	 */
	inheritWidthOnServer?: boolean;
}

/** The width states as the handle speaks them. */
const STATE_WORDS = {
	rail: "Closed",
	compact: "Compact",
	open: "Open",
	expanded: "Expanded",
} as const satisfies Record<LaneState, string>;

/** The lane's stops: the four width states of `core/lane-width.ts`. */
const LANE_TRACK = { snap: snapLaneWidth, step: stepLaneWidth };

/** A lane that never leaves the rail: one width, nothing persisted, no toggle heard. */
const FIXED_RAIL = {
	min: LANE_WIDTH_RANGE.min,
	max: LANE_WIDTH_RANGE.min,
	initial: LANE_WIDTH_RANGE.min,
} satisfies UseSplitterOptions;

/**
 * MiddleNavSplitter — the Blue lane's frame (DESIGN_SYSTEM.md §D.2). It sets the lane's width as
 * `--shell-lane-w` and names the width state on `data-lane-state` (`rail` · `compact` · `open` ·
 * `expanded`), which every lane part keys its layout on, so the server's first byte is already the
 * right presentation. The lane is never drawn at a width outside those four bands: a drag holds at the
 * nearest one, so releasing it moves nothing.
 *
 * The handle is a WAI-ARIA window splitter: arrows step, Home / End go to the ends, and Enter or a
 * double-click shuts and reopens the lane. `data-mode` (`collapsed` · `compact` · `full`) is the same
 * state under the density names the lanes not yet on `MiddleLane` key their stylesheets on.
 *
 * **On a tablet the lane is a drawer** (`core/shell-tier.ts`): the page keeps the width beside the 56px
 * rail, and the same toggle opens the lane over it (`data-lane-drawer="open"`) at the reader's own width.
 * There is no handle there, and that width is neither changed nor written, so it is back from 1024px up.
 *
 * **On a screen a fold divides in two the lane has a pane** (§D.16, `useFoldPane`): it stands `open` and as
 * wide as `styles/foldable.css` makes it, with no handle, no toggle and no drawer, and the reader's width is
 * left alone there too.
 *
 * Interactive — hydrate it in the app via a `features/<group>/islands/` wrapper.
 */
export function MiddleNavSplitter(props: MiddleNavSplitterProps): JSX.Element {
	const {
		children,
		publishWidthVar,
		publishWidthSelector = ".ui-app-shell",
		inheritWidthOnServer = false,
		mode = "resizable",
		...opts
	} = props;
	const fixed = mode === "fixed-rail";
	const tablet = useTabletShell();
	const paned = useFoldPane().value && !fixed;
	const asDrawer = tablet.value && !fixed && !paned;
	// Persistence is opt-in: the consuming app passes a `storageKey` (its registered storage-keys
	// dictionary value) so the package stays portable and never hardcodes an app key literal.
	const splitter = useSplitter(
		fixed ? FIXED_RAIL : {
			...opts,
			collapseEventName: asDrawer || paned ? undefined : opts.collapseEventName,
			track: LANE_TRACK,
			collapseBelow: LANE_BANDS.compact.min,
			reopenFrom: LANE_BANDS.open.min,
		},
	);
	const { width, dragging, toggle } = splitter;
	const rootRef = useRef<HTMLDivElement>(null);
	const drawer = useLaneDrawer({
		enabled: asDrawer,
		rootRef,
		eventName: opts.collapseEventName,
	});
	const drawn = !asDrawer
		? width.value
		: drawer.open.value
		? laneDrawerWidth(width.value)
		: LANE_BANDS.rail.min;
	const state = paned ? "open" : laneStateOf(drawn);
	const onServer = typeof document === "undefined";
	// `data-hydrated` gates the width transition (splitter.css): until it is set, a revive that
	// corrects the width snaps instead of animating from the server's number to the stored one. Set
	// after the first client paint, and only after a forced style read, so the corrected width and
	// the enabled transition can never land in the same style recalculation.
	const hydrated = useSignal(false);
	useEffect(() => {
		rootRef.current?.getBoundingClientRect();
		hydrated.value = true;
	}, []);

	// Opt-in width hoist: republish the live width onto the closest matching ancestor whenever it
	// changes, so a frame outside this subtree can position against the lane edge (client-only — effects
	// don't run during SSR, so the first paint falls back to the inherited `--shell-lane-w` default). A
	// tablet's frame stands beside the rail whether or not the drawer is open.
	useSignalEffect(() => {
		const px = `${tablet.value ? LANE_BANDS.rail.min : width.value}px`;
		if (!publishWidthVar || typeof document === "undefined") return;
		const target = rootRef.current?.closest(publishWidthSelector) as HTMLElement | null;
		target?.style.setProperty(publishWidthVar, px);
	});

	return (
		<div
			ref={rootRef}
			class="ui-splitter"
			data-lane-state={state}
			data-lane-mode={mode}
			data-lane-drawer={asDrawer && drawer.open.value ? "open" : undefined}
			data-mode={laneDensityOf(state)}
			data-dragging={dragging.value ? "true" : undefined}
			data-hydrated={hydrated.value ? "true" : undefined}
			style={styleVars({
				"--lane-band-min": `${LANE_BANDS[state].min}px`,
				"--shell-lane-w": onServer && inheritWidthOnServer && !fixed ? undefined : `${drawn}px`,
			})}
		>
			{asDrawer && (
				<Backdrop
					class="ui-splitter__scrim"
					visible={drawer.open.value}
					onClick={drawer.close}
				/>
			)}
			<div class="ui-splitter__body">{children}</div>
			{!fixed && (
				<div
					class="ui-splitter__handle"
					role="separator"
					aria-orientation="vertical"
					aria-label="Resize navigation lane"
					aria-valuenow={width.value}
					aria-valuemin={LANE_WIDTH_RANGE.min}
					aria-valuemax={LANE_WIDTH_RANGE.max}
					aria-valuetext={`${STATE_WORDS[state]}, ${width.value} pixels`}
					tabIndex={0}
					onPointerDown={splitter.onPointerDown}
					onPointerMove={splitter.onPointerMove}
					onPointerUp={splitter.onPointerUp}
					onPointerCancel={splitter.onPointerCancel}
					onDblClick={toggle}
					onKeyDown={(e) => {
						if (e.key !== "Enter") return splitter.onKeyDown(e);
						e.preventDefault();
						toggle();
					}}
				/>
			)}
		</div>
	);
}
