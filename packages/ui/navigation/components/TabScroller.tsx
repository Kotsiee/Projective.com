import type { ComponentChildren, JSX, RefObject } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import "../styles/tab-scroller.css";
import { cx } from "../../core/cx.ts";
import { prefersJumpToFinal } from "../../core/jump-to-final.ts";
import { IconShell } from "../../icons/components/IconShell.tsx";
import { type RailEdges, railEdges, railWheelDelta } from "../../layout/core/scroll-rail.ts";
import { revealOffset, tabPage, tabsOverflow } from "../core/tab-scroller.ts";

/** The class a host puts on its own scrolling element inside a {@link TabScroller}. */
export const TAB_TRACK_CLASS = "ui-tabscroll__track";

const CURRENT = "[aria-selected='true'], [aria-current]:not([aria-current='false'])";

// #region Types
/** Props for {@link TabScroller}. */
export interface TabScrollerProps {
	/** The host's tab list, the one element that scrolls. It carries {@link TAB_TRACK_CLASS}. */
	trackRef: RefObject<HTMLElement | null>;
	/** That tab list. The chevrons are drawn beside it, so a `role="tablist"` holds only tabs. */
	children: ComponentChildren;
	/** The current tab. When it changes, a current tab cut off at an edge is scrolled into view. */
	activeKey?: string | number | null;
	/** The active underline hangs 1px below the tabs, onto a hairline the host draws beneath them. */
	seam?: boolean;
	class?: string;
}
// #endregion

/**
 * TabScroller — the one overflow behaviour of every tab bar that scrolls (`DockTabs`, `TabMenu`,
 * `TabView` and the hand-built tablists).
 *
 * While the tabs fit it adds nothing. Once they do not, a chevron stands at each end for as long as
 * they overflow, the one at a reached end dimmed (`aria-disabled`) rather than removed, so the tabs
 * never move under the pointer. A press travels three quarters of the visible width. A vertical wheel
 * turn over the tabs scrolls them sideways until that end, then the page takes the wheel again; touch
 * pans natively on both axes. The tabs never scroll vertically.
 *
 * Overflow is measured against the scroller's own box, which includes the chevrons' room, so showing
 * them cannot change the answer. A `ResizeObserver` on the scroller, the track and each tab covers a
 * resize, a late font and a changed label; every render covers tabs added or removed.
 *
 * The chevrons are a pointer convenience and stay out of the tab order: focusing a tab scrolls it into
 * view by itself.
 */
export function TabScroller(props: TabScrollerProps): JSX.Element {
	const { trackRef, activeKey } = props;
	const rootRef = useRef<HTMLDivElement>(null);
	const observer = useRef<ResizeObserver | null>(null);
	const revealed = useRef(false);
	const overflow = useSignal(false);
	const edges = useSignal<RailEdges>({ back: false, forward: false });

	// #region Measurement
	function measure(): void {
		const root = rootRef.current;
		const track = trackRef.current;
		if (!root || !track) return;
		const next = railEdges(track);
		const prev = edges.peek();
		if (prev.back !== next.back || prev.forward !== next.forward) edges.value = next;
		// A track its stylesheet has turned into a column (a `DockTabs` rail) is not a scroller.
		const scrolls = getComputedStyle(track).overflowX !== "visible";
		overflow.value = scrolls && tabsOverflow(track.scrollWidth, root.clientWidth);
	}

	useLayoutEffect(() => {
		const root = rootRef.current;
		const track = trackRef.current;
		if (!root || !track) return;
		if (typeof ResizeObserver !== "undefined") {
			observer.current ??= new ResizeObserver(() => measure());
			const ro = observer.current;
			ro.disconnect();
			ro.observe(root);
			ro.observe(track);
			for (const child of Array.from(track.children)) ro.observe(child);
		}
		measure();
	});

	useEffect(() => {
		const track = trackRef.current;
		if (!track) return;
		const onWheel = (e: WheelEvent) => {
			if (!overflow.peek()) return;
			const rtl = getComputedStyle(track).direction === "rtl";
			const delta = railWheelDelta(e, railEdges(track), rtl, track.clientWidth);
			if (delta === 0) return;
			e.preventDefault();
			track.scrollBy({ left: delta, behavior: "auto" });
		};
		track.addEventListener("scroll", measure, { passive: true });
		track.addEventListener("wheel", onWheel, { passive: false });
		return () => {
			track.removeEventListener("scroll", measure);
			track.removeEventListener("wheel", onWheel);
			observer.current?.disconnect();
		};
	}, []);
	// #endregion

	useEffect(() => {
		const track = trackRef.current;
		if (!track || !overflow.value || activeKey === undefined || activeKey === null) return;
		const tab = track.querySelector(CURRENT);
		if (!tab) return;
		const left = revealOffset(track.getBoundingClientRect(), tab.getBoundingClientRect());
		const settled = revealed.current;
		revealed.current = true;
		if (left === 0) return;
		track.scrollBy({ left, behavior: settled && !prefersJumpToFinal() ? "smooth" : "auto" });
	}, [activeKey, overflow.value]);

	function step(dir: -1 | 1): void {
		const track = trackRef.current;
		if (!track) return;
		const rtl = getComputedStyle(track).direction === "rtl";
		track.scrollBy({
			left: dir * (rtl ? -1 : 1) * tabPage(track.clientWidth),
			behavior: prefersJumpToFinal() ? "auto" : "smooth",
		});
	}

	function chevron(dir: -1 | 1): JSX.Element {
		const live = dir === 1 ? edges.value.forward : edges.value.back;
		return (
			<button
				type="button"
				class={cx("ui-tabscroll__step", dir === 1 && "ui-tabscroll__step--next")}
				aria-label={dir === 1 ? "Scroll tabs forward" : "Scroll tabs backward"}
				aria-disabled={live ? undefined : "true"}
				tabIndex={-1}
				// A press must not take focus from the tab that holds it.
				onMouseDown={(e) => e.preventDefault()}
				onClick={() => live && step(dir)}
			>
				{/* The set's own chevron, without the whole registry: a landing page loads this. */}
				<IconShell size="sm">
					<path d={dir === 1 ? "M9 6l6 6-6 6" : "M15 6l-6 6 6 6"} />
				</IconShell>
			</button>
		);
	}

	return (
		<div
			ref={rootRef}
			class={cx("ui-tabscroll", props.seam && "ui-tabscroll--seam", props.class)}
			data-overflow={overflow.value ? "true" : undefined}
		>
			{overflow.value ? chevron(-1) : null}
			{props.children}
			{overflow.value ? chevron(1) : null}
		</div>
	);
}
