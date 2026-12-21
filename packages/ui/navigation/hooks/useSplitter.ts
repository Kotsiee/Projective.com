import { type Signal, useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { LANE_DEFAULT_WIDTH, LANE_WIDTH_RANGE } from "../core/lane-width.ts";

/**
 * The widths an element may stop at. Without one a drag stops anywhere between `min` and `max`; with
 * one the element is never drawn at a width the track does not allow, mid-drag included.
 */
export interface SplitterTrack {
	/** The allowed width nearest to `raw`. */
	snap: (raw: number) => number;
	/** The allowed width one keyboard step of `delta` px from `width`. */
	step: (width: number, delta: number) => number;
}

export interface UseSplitterOptions {
	/** Minimum lane width (px). */
	min?: number;
	/** Maximum lane width (px). */
	max?: number;
	/** Initial lane width (px). */
	initial?: number;
	/** localStorage key to persist the width across sessions. */
	storageKey?: string;
	/** The widths the element may stop at (see {@link SplitterTrack}). Omit it for free resizing. */
	track?: SplitterTrack;
	/** Width below which the element counts as collapsed (default 96). */
	collapseBelow?: number;
	/**
	 * The narrowest width {@link Splitter.toggle} reopens to (default {@link collapseBelow}). A width
	 * under it is never remembered as the one to return to.
	 */
	reopenFrom?: number;
	/**
	 * When set, the hook listens for this window `CustomEvent` and toggles the lane between its
	 * collapsed rail (`min`) and the last reopenable width — the programmatic equivalent of dragging the
	 * handle shut, so a button elsewhere (e.g. the lane's own footer toggle) can collapse/expand it. A
	 * `detail.collapsed` boolean forces a direction; omit it to plain-toggle. Opt-in so the package
	 * stays portable and event-free by default.
	 */
	collapseEventName?: string;
	/**
	 * Which edge of the resized element carries the handle. `end` (default) is the lane's trailing
	 * edge — dragging toward inline-end widens it. `start` is a right-docked panel's leading edge, so
	 * the drag delta inverts: dragging toward inline-start widens it.
	 */
	edge?: "start" | "end";
	/** Arrow-key resize step (px) for the handle's {@link Splitter.onKeyDown}. */
	step?: number;
	/**
	 * Opt-in drag-to-close. While a drag would take the element below this width (the raw pointer
	 * width, before the `min` clamp) {@link Splitter.collapsePending} is set, and releasing there calls
	 * {@link onReleaseCollapse} instead of resizing — the width snaps back to where the drag started, so
	 * the element reopens at the width it had. Both must be set.
	 */
	releaseCollapseAt?: number;
	/** Called when a drag is released past {@link releaseCollapseAt}. */
	onReleaseCollapse?: () => void;
	/**
	 * Called with the committed width every time the hook persists one — a released drag, a keyboard
	 * step, a collapse/expand toggle. Lets a host mirror the width somewhere the SERVER can read (a
	 * cookie), so the next response paints the lane at its real width in the first byte. Opt-in, like
	 * {@link storageKey}: the package never writes a cookie of its own.
	 */
	onCommit?: (width: number) => void;
}

export interface Splitter {
	/** Current lane width in px (reactive). */
	width: Signal<number>;
	/**
	 * Whether the handle is being actively dragged. Lets the view suppress the lane's width transition
	 * mid-drag (so the panel tracks the pointer 1:1) while keeping it smooth for programmatic
	 * collapse/expand.
	 */
	dragging: Signal<boolean>;
	onPointerDown: (e: PointerEvent) => void;
	onPointerMove: (e: PointerEvent) => void;
	onPointerUp: (e: PointerEvent) => void;
	/** Abandons a drag (`pointercancel`): keeps the width reached, never collapses. */
	onPointerCancel: (e: PointerEvent) => void;
	/** A drag is currently past `releaseCollapseAt` — releasing now closes the element. */
	collapsePending: Signal<boolean>;
	/**
	 * Keyboard resize for a focusable `role="separator"` handle: the arrow keys move the handle by
	 * `step` (so ArrowLeft widens a `start`-edge panel and narrows an `end`-edge lane), Home/End jump to
	 * the minimum/maximum. Persisted like a drag.
	 */
	onKeyDown: (e: KeyboardEvent) => void;
	/** Shut the element to `min`, or reopen it at the width it last had. Persisted like a drag. */
	toggle: () => void;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/** The pointer and arrow keys are physical, so an element laid out right-to-left grows the other way. */
function isRtl(e: Event): boolean {
	return getComputedStyle(e.currentTarget as Element).direction === "rtl";
}

/**
 * Drag-resize logic for the middle-nav Splitter (DESIGN_SYSTEM.md Part D.2). Signal-first; drag
 * bookkeeping lives in a ref so it survives re-renders. The lane passes the four-state `track`
 * (`core/lane-width.ts`); the right panel resizes freely between its `min` and `max`.
 */
export function useSplitter(opts: UseSplitterOptions = {}): Splitter {
	const {
		min = LANE_WIDTH_RANGE.min,
		max = LANE_WIDTH_RANGE.max,
		initial = LANE_DEFAULT_WIDTH,
		storageKey,
		track,
		collapseBelow = 96,
		reopenFrom = collapseBelow,
		collapseEventName,
		edge = "end",
		step = 16,
		releaseCollapseAt,
		onReleaseCollapse,
		onCommit,
	} = opts;
	// A `start`-edge handle grows the element as the pointer moves toward inline-start.
	const sign = edge === "start" ? -1 : 1;
	const settle = (raw: number): number => clamp(track ? track.snap(raw) : raw, min, max);

	const restore = (): number => {
		if (!storageKey || typeof localStorage === "undefined") return settle(initial);
		try {
			const v = localStorage.getItem(storageKey);
			const n = v ? Number(v) : NaN;
			// A non-numeric value (hand-edited, another app's) falls back rather than painting a NaN lane.
			return settle(Number.isFinite(n) ? Math.round(n) : initial);
		} catch {
			return settle(initial);
		}
	};

	// Whole pixels only: the stored value is mirrored into a cookie and a pre-paint script, and a
	// fractional pointer delta would otherwise make the server's width and the restored one disagree.
	const persist = (raw: number) => {
		const v = Math.round(raw);
		onCommit?.(v);
		if (!storageKey || typeof localStorage === "undefined") return;
		try {
			localStorage.setItem(storageKey, String(v));
		} catch {
			/* storage unavailable — non-fatal */
		}
	};

	const width = useSignal(restore());
	const dragging = useSignal(false);
	const collapsePending = useSignal(false);
	const drag = useRef({ active: false, startX: 0, startW: 0, sign });
	// The width to return to when expanding out of the collapsed rail. A host may pass a COLLAPSED width
	// as `initial` (the server's copy of a shut lane), which is no width to expand back to — the default is.
	const lastExpanded = useRef(
		[width.value, initial].find((w) => w >= reopenFrom) ?? LANE_DEFAULT_WIDTH,
	);
	const commit = () => {
		if (width.value >= reopenFrom) lastExpanded.current = width.value;
		persist(width.value);
	};

	const onPointerDown = (e: PointerEvent) => {
		if (e.button !== 0) return;
		drag.current = {
			active: true,
			startX: e.clientX,
			startW: width.value,
			sign: isRtl(e) ? -sign : sign,
		};
		dragging.value = true;
		(e.currentTarget as Element).setPointerCapture?.(e.pointerId);
	};
	const onPointerMove = (e: PointerEvent) => {
		if (!drag.current.active) return;
		const raw = drag.current.startW + drag.current.sign * (e.clientX - drag.current.startX);
		width.value = settle(raw);
		collapsePending.value = !!onReleaseCollapse && releaseCollapseAt !== undefined &&
			raw < releaseCollapseAt;
	};
	const onPointerUp = () => {
		if (!drag.current.active) return;
		drag.current.active = false;
		dragging.value = false;
		if (collapsePending.value) {
			collapsePending.value = false;
			width.value = drag.current.startW;
			onReleaseCollapse?.();
			return;
		}
		commit();
	};
	const onPointerCancel = () => {
		collapsePending.value = false;
		onPointerUp();
	};
	const onKeyDown = (e: KeyboardEvent) => {
		let next: number;
		if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
			const toward = (e.key === "ArrowRight" ? 1 : -1) * (isRtl(e) ? -sign : sign);
			next = track ? track.step(width.value, toward * step) : width.value + toward * step;
		} else if (e.key === "Home") next = min;
		else if (e.key === "End") next = max;
		else return;
		e.preventDefault();
		width.value = clamp(next, min, max);
		commit();
	};
	const toggle = (collapsed: boolean = width.value >= collapseBelow) => {
		if (collapsed === width.value < collapseBelow) return;
		if (collapsed) {
			if (width.value >= reopenFrom) lastExpanded.current = width.value;
			width.value = min;
		} else {
			width.value = clamp(lastExpanded.current, reopenFrom, max);
		}
		persist(width.value);
	};

	// Opt-in: collapse/expand via a window CustomEvent (a footer/toolbar toggle elsewhere).
	useEffect(() => {
		if (!collapseEventName || typeof globalThis.addEventListener !== "function") return;
		const onToggle = (e: Event) => {
			toggle(((e as CustomEvent).detail as { collapsed?: boolean } | null)?.collapsed);
		};
		globalThis.addEventListener(collapseEventName, onToggle);
		return () => globalThis.removeEventListener(collapseEventName, onToggle);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [collapseEventName]);

	return {
		width,
		dragging,
		onPointerDown,
		onPointerMove,
		onPointerUp,
		onPointerCancel,
		collapsePending,
		onKeyDown,
		toggle: () => toggle(),
	};
}
